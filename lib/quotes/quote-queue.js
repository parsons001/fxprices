import { sendBatch } from "@vercel/queue";
import { quoteJobStore } from "../db/quote-job-store.js";

export const JOB_TOPIC = "quote-refresh-provider";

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
  for (let offset = 0; offset < batches.length; offset += 100) {
    const messages = batches.slice(offset, offset + 100);
    try {
      const results = await publish(JOB_TOPIC, messages);
      if (results.some((result) => result.status === "failed")) {
        failure ??= new Error(
          "Some provider jobs could not be queued; resume this run to retry publishing.",
        );
      }
    } catch (error) {
      failure ??= error;
    }
  }
  // Try every batch before reporting a failure, so other jobs can still run.
  if (failure) throw failure;
}
