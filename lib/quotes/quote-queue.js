import { sendBatch } from "@vercel/queue";
import { quoteJobStore } from "../db/quote-job-store.js";

export const JOB_TOPIC = "quote-refresh-provider";
const MAX_PUBLISH_ATTEMPTS = 3;

// Both starting and resuming a run publish the same independent provider jobs.
export async function enqueueQuoteRun(
  runId,
  generation = runId,
  { store = quoteJobStore, publish = sendBatch } = {},
) {
  const jobs = await store.pendingJobs(runId);
  const groups = new Map();
  for (const { provider, context } of jobs) {
    const { senderCountry, sourceCurrency, currency } = context;
    const key = `${provider}:${senderCountry}:${sourceCurrency}:${currency}`;
    groups.set(key, {
      payload: { runId, provider, senderCountry, sourceCurrency, currency },
      idempotencyKey: `${generation}:${key}`,
    });
  }
  const batches = [...groups.values()];
  let failure;
  const publishCalls = [];
  for (let offset = 0; offset < batches.length; offset += 100) {
    let messages = batches.slice(offset, offset + 100);
    publishCalls.push(
      (async () => {
        for (
          let attempt = 0;
          messages.length && attempt < MAX_PUBLISH_ATTEMPTS;
          attempt++
        ) {
          if (attempt > 0) {
            await new Promise((resolve) =>
              setTimeout(resolve, 250 * 2 ** (attempt - 1)),
            );
          }
          try {
            const results = await publish(JOB_TOPIC, messages);
            const retryableMessages = [];
            results.forEach((result, index) => {
              if (result.status !== "failed") return;
              if (result.retryable && attempt < MAX_PUBLISH_ATTEMPTS - 1) {
                retryableMessages.push(messages[index]);
              } else {
                failure ??= new Error(
                  "Some provider jobs could not be queued; resume this run to retry publishing.",
                );
              }
            });
            messages = retryableMessages;
          } catch (error) {
            failure ??= error;
            return;
          }
        }
      })(),
    );
  }
  await Promise.all(publishCalls);
  // Try every batch before reporting a failure, so other jobs can still run.
  if (failure) throw failure;
}
