import { updateConversion } from "./update-conversion.js";
import { updateSend } from "./update-send.js";
import { quoteJobStore } from "../db/quote-job-store.js";
import {
  JOB_LEASE_MS,
  MAX_PROVIDER_ATTEMPTS,
  PROVIDERS,
  retryDelay,
  isTerminalJob,
} from "./quote-jobs.js";

const SLOT_RENEW_INTERVAL_MS = JOB_LEASE_MS / 6;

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
  now = Date.now,
} = {}) {
  async function processOne(
    { jobId, provider },
    sharedSlot,
    runs = new Map(),
    loadedJob,
    startedRuns = new Set(),
  ) {
    if (typeof jobId !== "string" || !PROVIDERS.includes(provider))
      throw new Error("Invalid quote job");
    const existing = loadedJob ?? (await store.job(jobId));
    if (!existing || existing.provider !== provider || isTerminalJob(existing))
      return;
    const slot = sharedSlot ?? (await store.acquireSlot(provider));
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
      if (!startedRuns.has(job.runId)) {
        await store.markRunning(job.runId);
        startedRuns.add(job.runId);
      }
      let result = job.result;
      if (!result) {
        if (!runs.has(job.runId)) runs.set(job.runId, store.run(job.runId));
        const run = await runs.get(job.runId);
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
      if (!sharedSlot) await store.releaseSlot(slot);
    }
  }

  return async function processQuoteJob(message) {
    const { jobIds, provider, runId, senderCountry, sourceCurrency, currency } =
      message;
    // Keep accepting messages published before country/provider jobs were introduced.
    if (!jobIds && !runId) return processOne(message);
    if (!PROVIDERS.includes(provider))
      throw new Error("Invalid quote provider");
    const deadline = now() + JOB_LEASE_MS;
    let loaded;
    if (jobIds) {
      if (
        !Array.isArray(jobIds) ||
        !jobIds.length ||
        jobIds.length > 25 ||
        jobIds.some((id) => typeof id !== "string")
      )
        throw new Error("Invalid quote batch");
      loaded = await store.batchJobs([...new Set(jobIds)], provider);
    } else {
      if (
        typeof runId !== "string" ||
        typeof senderCountry !== "string" ||
        !senderCountry
      )
        throw new Error("Invalid country quote job");
      if (
        (sourceCurrency !== undefined || currency !== undefined) &&
        (typeof sourceCurrency !== "string" ||
          !sourceCurrency ||
          typeof currency !== "string" ||
          !currency)
      )
        throw new Error("Invalid quote currency pair");
      loaded = await store.countryJobs(
        runId,
        provider,
        senderCountry,
        sourceCurrency,
        currency,
      );
    }
    const jobs = loaded.filter((job) => !isTerminalJob(job));
    const runs = new Map();
    const startedRuns = new Set();
    let next = 0;
    let failure;
    let slot;
    try {
      if (jobs.length) {
        slot = await store.acquireSlot(provider);
        if (slot && now() < deadline) {
          let lastSlotRenewalAt = now();
          while (next < jobs.length && now() < deadline) {
            const currentTime = now();
            if (currentTime - lastSlotRenewalAt >= SLOT_RENEW_INTERVAL_MS) {
              if (!(await store.renewSlot(slot)))
                throw new RetryQuoteJob("Provider slot expired", 15);
              lastSlotRenewalAt = currentTime;
            }
            const job = jobs[next++];
            try {
              await processOne(
                { jobId: job._id, provider },
                slot,
                runs,
                job,
                startedRuns,
              );
            } catch (error) {
              failure ??= error;
            }
          }
        }
      }
    } catch (error) {
      failure ??= error;
    } finally {
      if (slot)
        await store.releaseSlot(slot).catch((error) => {
          failure ??= error;
        });
    }
    if (next < jobs.length)
      failure ??= new RetryQuoteJob("Quote batch has pending requests", 15);
    if (failure) throw failure;
  };
}

export const processQuoteJob = createQuoteWorker();
