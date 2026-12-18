// One queue delivery works through concurrent batches for one provider run.
import { updateConversion } from "../quotes/update-conversion.js";
import { updateSend } from "../quotes/update-send.js";
import { providerRunStore, TERMINAL_STATUSES } from "./provider-run-store.js";
import { providerRequests, PROVIDERS } from "./quote-plan.js";

export const MAX_ATTEMPTS = 3;
const BACKOFF_MS = [5_000, 10_000];
const WORK_BUDGET_MS = 150_000;

export class ContinueProviderRun extends Error {
  constructor(message, afterSeconds = 1) {
    super(message);
    this.afterSeconds = afterSeconds;
  }
}

export function queueRetry(error) {
  return { afterSeconds: error.afterSeconds ?? 30 };
}

function failedResult(context, provider, message) {
  return {
    ...context,
    fetchedAt: new Date().toISOString(),
    quotes: [],
    errors: [{ provider, message }],
  };
}

export function createQuoteWorker({
  store = providerRunStore,
  updates = { convert: updateConversion, send: updateSend },
  expectedProvider,
  now = Date.now,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  budgetMs = WORK_BUDGET_MS,
} = {}) {
  return async function processProviderRun({ runId, provider }) {
    if (
      !/^[a-f\d]{24}$/i.test(runId ?? "") ||
      !PROVIDERS.includes(provider) ||
      (expectedProvider && provider !== expectedProvider)
    )
      throw new Error("Invalid provider run message");
    const existing = await store.run(runId);
    if (!existing || TERMINAL_STATUSES.includes(existing.status)) return;
    if (existing.provider !== provider)
      throw new Error("Provider run mismatch");
    let run = await store.claim(runId, provider);
    if (!run) throw new ContinueProviderRun("Provider is already running", 10);
    const deadline = now() + budgetMs;
    // Also separate launches across successive deliveries/runs by a full second.
    let nextLaunch = now() + 1000;
    try {
      const requests = providerRequests(
        provider,
        run.countries,
        run.configuration,
      );
      while (run.nextIndex < requests.length) {
        if (now() >= deadline) {
          await store.release(run);
          throw new ContinueProviderRun(
            "Continue provider run from its saved batch",
          );
        }
        const start = run.nextIndex;
        const contexts = requests.slice(start, start + run.requestsPerSecond);
        const saved = await store.outcomes(run, contexts, start);
        const attempts = { ...run.attempts };
        let pending = contexts
          .map((context, offset) => ({ context, index: start + offset }))
          .filter((_, offset) => !saved[offset]);
        while (pending.length) {
          if (now() >= deadline) {
            await store.release(run);
            throw new ContinueProviderRun("Continue unfinished provider batch");
          }
          const exhausted = pending.filter(
            ({ index }) => (attempts[index]?.count ?? 0) >= MAX_ATTEMPTS,
          );
          await Promise.all(
            exhausted.map(({ context, index }) =>
              store.saveOutcome(
                run,
                context,
                index,
                failedResult(
                  context,
                  provider,
                  attempts[index].error ??
                    "Request interrupted during its final attempt",
                ),
                MAX_ATTEMPTS,
              ),
            ),
          );
          pending = pending.filter(
            ({ index }) => (attempts[index]?.count ?? 0) < MAX_ATTEMPTS,
          );
          if (!pending.length) break;
          nextLaunch = Math.max(
            nextLaunch,
            ...pending.map(({ index }) => attempts[index]?.retryAtMs ?? 0),
          );
          await sleep(Math.max(0, nextLaunch - now()));
          for (const { index } of pending) {
            attempts[index] = {
              ...attempts[index],
              count: (attempts[index]?.count ?? 0) + 1,
            };
          }
          // Persist attempts before network I/O so interrupted deliveries cannot reset the limit.
          await store.recordAttempts(run, attempts);
          nextLaunch = now() + 1000;
          const retry = [];
          const outcomes = await Promise.allSettled(
            pending.map(async ({ context, index }) => {
              let result;
              try {
                result = await updates[context.mode]({
                  ...context,
                  settings: run.configuration,
                  providers: [provider],
                });
                if (
                  !Array.isArray(result.quotes) ||
                  !Array.isArray(result.errors)
                )
                  throw new Error("Invalid provider quote response");
                if (!result.quotes.length && !result.errors.length)
                  throw new Error("Provider returned no quotes");
              } catch (error) {
                result = failedResult(
                  context,
                  provider,
                  error.message ?? String(error),
                );
              }
              if (result.errors.length) {
                attempts[index].error = result.errors
                  .map((error) => error.message)
                  .join("; ");
                if (attempts[index].count < MAX_ATTEMPTS) {
                  attempts[index].retryAtMs =
                    now() + BACKOFF_MS[attempts[index].count - 1];
                  retry.push({ context, index });
                  return;
                }
              }
              // Each successful response is durable before waiting for slower requests.
              await store.saveOutcome(
                run,
                context,
                index,
                result,
                attempts[index].count,
              );
            }),
          );
          const storageFailure = outcomes.find(
            (outcome) => outcome.status === "rejected",
          );
          if (storageFailure) throw storageFailure.reason;
          await store.recordAttempts(run, attempts);
          pending = retry;
          if (pending.length) {
            const attempt = Math.max(
              ...pending.map(({ index }) => attempts[index].count),
            );
            nextLaunch = Math.max(nextLaunch, now() + BACKOFF_MS[attempt - 1]);
          }
        }
        run = await store.completeBatch(run, contexts, start);
      }
      await store.finish(run);
    } catch (error) {
      if (error instanceof ContinueProviderRun) throw error;
      // Storage interruptions redeliver the same run; already saved responses are skipped.
      await store.release(run).catch(() => {});
      throw error;
    }
  };
}
