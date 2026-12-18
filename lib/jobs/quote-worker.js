import { setTimeout as wait } from "node:timers/promises";
import { updateConversion } from "../quotes/update-conversion.js";
import { updateSend } from "../quotes/update-send.js";
import { providerRunStore, TERMINAL_STATUSES } from "./provider-run-store.js";
import { providerRequests, PROVIDERS } from "./quote-plan.js";

export const MAX_ATTEMPTS = 3;
const BACKOFF_MS = [5_000, 10_000];
const WORK_BUDGET_MS = 150_000;
const CHECKPOINT_MS = 2_000;
const RECOVERY_MS = 30_000;
const MAX_CONCURRENT_REQUESTS = 10;

export class ContinueProviderRun extends Error {
  constructor(message, afterSeconds = 1) {
    super(message);
    this.afterSeconds = afterSeconds;
  }
}

export function queueRetry(error) {
  return { afterSeconds: error.afterSeconds ?? 30 };
}

function failedResult(context, provider, error) {
  return {
    ...context,
    fetchedAt: new Date().toISOString(),
    quotes: [],
    errors: [
      {
        provider,
        message: error.message ?? String(error),
        ...(Number.isFinite(error.retryAtMs)
          ? { retryAtMs: error.retryAtMs }
          : {}),
        ...(Number.isInteger(error.status) ? { httpStatus: error.status } : {}),
      },
    ],
  };
}

export function createQuoteWorker({
  store = providerRunStore,
  updates = { convert: updateConversion, send: updateSend },
  expectedProvider,
  now = Date.now,
  sleep = (ms, signal) => wait(ms, undefined, { signal }),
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
    const concurrency = MAX_CONCURRENT_REQUESTS;
    const active = new Map();
    const attempts = structuredClone(run.attempts);
    const throttle = {
      rate: run.requestsPerSecond,
      cooldownUntil: 0,
      nextLaunchAt: now(),
      recoverySince: now(),
      successes: 0,
      ...run.throttle,
    };
    let persistence = Promise.resolve();
    let failure;
    // Serialize state writes so concurrent completions cannot overwrite newer attempts/cooldowns.
    const persist = () => {
      const write = persistence.then(() =>
        store.recordState(run, structuredClone(attempts), { ...throttle }),
      );
      persistence = write.catch(() => {});
      return write;
    };
    try {
      const requests = providerRequests(
        provider,
        run.countries,
        run.configuration,
      );
      const outcomes = await store.outcomes(run, requests, 0);
      let lastCheckpoint = now();
      let dirty = true;
      const checkpoint = async () => {
        dirty = false;
        run = await store.checkpoint(run, requests, outcomes.slice());
        lastCheckpoint = now();
      };

      async function processRequest(index) {
        const context = requests[index];
        let result;
        try {
          result = await updates[context.mode]({
            ...context,
            settings: run.configuration,
            providers: [provider],
          });
          if (!Array.isArray(result.quotes) || !Array.isArray(result.errors))
            throw new Error("Invalid provider quote response");
          if (!result.quotes.length && !result.errors.length)
            throw new Error("Provider returned no quotes");
        } catch (error) {
          result = failedResult(context, provider, error);
        }
        if (result.errors.length) {
          const limited = result.errors.some(
            (error) => error.httpStatus === 429,
          );
          const currentTime = now();
          // One reduction per cooldown episode prevents simultaneous 429s collapsing the rate.
          if (limited && currentTime >= throttle.cooldownUntil) {
            throttle.rate = Math.max(
              Math.min(0.25, run.requestsPerSecond),
              throttle.rate / 2,
            );
          }
          if (limited) {
            throttle.successes = 0;
            throttle.recoverySince = currentTime;
            throttle.cooldownUntil = Math.max(
              throttle.cooldownUntil,
              currentTime + 5000,
            );
          }
          for (const error of result.errors) {
            if (Number.isFinite(error.retryAtMs))
              throttle.cooldownUntil = Math.max(
                throttle.cooldownUntil,
                error.retryAtMs,
              );
          }
          attempts[index].error = result.errors
            .map((error) => error.message)
            .join("; ");
          attempts[index].retryAtMs = Math.max(
            throttle.cooldownUntil,
            currentTime + (BACKOFF_MS[attempts[index].count - 1] ?? 0),
          );
          await persist();
          if (attempts[index].count < MAX_ATTEMPTS) return;
        } else {
          // Recover cautiously after sustained successful responses, never above the configured ceiling.
          throttle.successes++;
          if (
            now() >= throttle.cooldownUntil &&
            now() - throttle.recoverySince >= RECOVERY_MS &&
            throttle.successes >= 10
          ) {
            throttle.rate = Math.min(run.requestsPerSecond, throttle.rate + 1);
            throttle.successes = 0;
            throttle.recoverySince = now();
          }
        }
        await store.saveOutcome(
          run,
          context,
          index,
          result,
          attempts[index].count,
        );
        outcomes[index] = { ...result, attempts: attempts[index].count };
        delete attempts[index];
        dirty = true;
        await persist();
      }

      while (!failure) {
        if (dirty && now() - lastCheckpoint >= CHECKPOINT_MS)
          await checkpoint();
        if (now() >= deadline) break;
        const pending = requests
          .map((_, index) => index)
          .filter((index) => !outcomes[index] && !active.has(index));
        if (!pending.length && !active.size) break;

        // Recover interrupted final attempts without issuing a fourth provider request.
        const exhausted = pending.find(
          (index) => (attempts[index]?.count ?? 0) >= MAX_ATTEMPTS,
        );
        if (exhausted !== undefined) {
          const result = failedResult(
            requests[exhausted],
            provider,
            new Error(
              attempts[exhausted].error ??
                "Request interrupted during its final attempt",
            ),
          );
          await store.saveOutcome(
            run,
            requests[exhausted],
            exhausted,
            result,
            MAX_ATTEMPTS,
          );
          outcomes[exhausted] = { ...result, attempts: MAX_ATTEMPTS };
          delete attempts[exhausted];
          dirty = true;
          await persist();
          continue;
        }

        // Retries and fresh requests share the same pacing and concurrency budget.
        pending.sort(
          (a, b) =>
            (attempts[a]?.retryAtMs ?? 0) - (attempts[b]?.retryAtMs ?? 0) ||
            a - b,
        );
        const index = pending[0];
        const readyAt = Math.max(
          throttle.nextLaunchAt,
          throttle.cooldownUntil,
          attempts[index]?.retryAtMs ?? 0,
        );
        if (
          index !== undefined &&
          active.size < concurrency &&
          readyAt <= now()
        ) {
          attempts[index] = {
            ...attempts[index],
            count: (attempts[index]?.count ?? 0) + 1,
          };
          await persist();
          // A response may have introduced a cooldown while the attempt write was in flight.
          if (failure || now() < throttle.cooldownUntil || now() >= deadline) {
            attempts[index].count--;
            await persist();
            continue;
          }
          throttle.nextLaunchAt = now() + 1000 / throttle.rate;
          const task = processRequest(index)
            .catch((error) => {
              failure ??= error;
            })
            .finally(() => active.delete(index));
          active.set(index, task);
          continue;
        }
        // Do not occupy a function for a long cooldown. Drain in-flight requests before releasing.
        if (!active.size && readyAt >= deadline) break;
        const wakeAt = Math.min(
          deadline,
          lastCheckpoint + CHECKPOINT_MS,
          index !== undefined && active.size < concurrency ? readyAt : Infinity,
        );
        const controller = new AbortController();
        try {
          await Promise.race([
            ...active.values(),
            sleep(Math.max(1, wakeAt - now()), controller.signal),
          ]);
        } finally {
          controller.abort();
        }
        if (!dirty && now() - lastCheckpoint >= CHECKPOINT_MS)
          lastCheckpoint = now();
      }
      // Complete and save requests already in flight before yielding ownership.
      await Promise.all(active.values());
      await persistence;
      if (failure) throw failure;
      await persist();
      await checkpoint();
      if (run.progress.pending) {
        await store.release(run);
        throw new ContinueProviderRun(
          "Continue paced provider run",
          Math.min(
            300,
            Math.max(1, Math.ceil((throttle.cooldownUntil - now()) / 1000)),
          ),
        );
      }
      await store.finish(run);
    } catch (error) {
      await Promise.all(active.values());
      await persistence;
      if (!(error instanceof ContinueProviderRun))
        await store.release(run).catch(() => {});
      throw error;
    }
  };
}
