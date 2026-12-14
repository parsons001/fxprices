import { updateConversion } from "./update-conversion.js";
import { updateSend } from "./update-send.js";
import { quoteJobStore } from "../db/quote-job-store.js";
import {
  MAX_PROVIDER_ATTEMPTS,
  PROVIDERS,
  retryDelay,
  isTerminalJob,
} from "./quote-jobs.js";

export class RetryQuoteJob extends Error {
  constructor(message, afterSeconds) {
    super(message);
    this.afterSeconds = afterSeconds;
  }
}

export function queueRetry(error, metadata) {
  return {
    afterSeconds: error.afterSeconds ?? retryDelay(metadata.deliveryCount),
  };
}

export function createQuoteWorker({
  store = quoteJobStore,
  updates = { convert: updateConversion, send: updateSend },
} = {}) {
  return async function processQuoteJob({ jobId, provider }) {
    if (typeof jobId !== "string" || !PROVIDERS.includes(provider))
      throw new Error("Invalid quote job");
    const existing = await store.job(jobId);
    if (!existing || existing.provider !== provider || isTerminalJob(existing))
      return;
    const slot = await store.acquireSlot(provider);
    if (!slot)
      throw new RetryQuoteJob("Provider concurrency limit reached", 15);
    let claimed;
    try {
      claimed = await store.claim(jobId, provider);
      if (!claimed)
        throw new RetryQuoteJob(
          "Job is already running or waiting to retry",
          30,
        );
      const { job, token } = claimed;
      let result = job.result;
      if (!result) {
        const run = await store.run(job.runId);
        if (!run) throw new Error("Quote run unavailable");
        if (job.attempts > MAX_PROVIDER_ATTEMPTS) {
          const error =
            job.lastError ??
            "Provider job exceeded its attempt limit after an interruption";
          result = {
            ...job.context,
            fetchedAt: new Date().toISOString(),
            quotes: [],
            errors: [{ provider, message: error }],
            providerResults: [
              {
                provider,
                status: "failed",
                error,
                durationMs: 0,
                startedAtMs: Date.now(),
                completedAtMs: Date.now(),
              },
            ],
          };
        } else {
          result = await updates[job.context.mode]({
            ...job.context,
            settings: run.configuration,
            providers: [provider],
            persist: false,
          });
          const outcome = result.providerResults[0];
          if (!outcome || result.providerResults.length !== 1)
            throw new Error("Expected exactly one provider result");
          if (outcome.retryable && job.attempts < MAX_PROVIDER_ATTEMPTS) {
            const delay = retryDelay(job.attempts);
            await store.retry(jobId, provider, token, outcome.error, delay);
            throw new RetryQuoteJob(outcome.error, delay);
          }
        }
        // A storage retry reuses this result instead of calling the provider again.
        await store.saveResult(jobId, provider, token, result);
      }
      await store.finish(jobId, provider, token, result);
    } catch (error) {
      if (claimed && !(error instanceof RetryQuoteJob)) {
        await store
          .retry(
            jobId,
            provider,
            claimed.token,
            "Job interrupted before completion; retrying with any saved result.",
            30,
          )
          .catch((recordError) => {
            console.error("Could not record job retry", recordError);
          });
      }
      throw error;
    } finally {
      await store.releaseSlot(slot);
    }
  };
}

export const processQuoteJob = createQuoteWorker();
