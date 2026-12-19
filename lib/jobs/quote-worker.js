import { setTimeout as wait } from "node:timers/promises";
import { MAX_CONCURRENT_REQUESTS } from "../config/quote-limits.js";
import { updateConversion } from "../quotes/update-conversion.js";
import { updateSend } from "../quotes/update-send.js";
import { providerRunStore, TERMINAL_STATUSES } from "./provider-run-store.js";
import { providerRequests, PROVIDERS } from "./quote-plan.js";

export const MAX_ATTEMPTS = 3;
const BACKOFF_MS = [5_000, 10_000];
const CHECKPOINT_MS = 5_000;
const MAX_INLINE_COOLDOWN_MS = 30_000;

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

function createThrottle(run, now) {
  const savedThrottle = { ...run.throttle };
  delete savedThrottle.successes;
  delete savedThrottle.recoverySince;
  return {
    rate: run.requestsPerSecond,
    cooldownUntil: 0,
    nextLaunchAt: now(),
    ...savedThrottle,
  };
}

function recordThrottleFailure(run, throttle, attempts, index, errors, now) {
  const limited = errors.some((error) => error.httpStatus === 429);
  const currentTime = now();
  // Reduce the rate only once during a cooldown, even if concurrent requests get 429s.
  if (limited && currentTime >= throttle.cooldownUntil) {
    throttle.rate = Math.max(
      Math.min(0.25, run.requestsPerSecond),
      throttle.rate / 2,
    );
  }
  if (limited) {
    throttle.cooldownUntil = Math.max(
      throttle.cooldownUntil,
      currentTime + 5000,
    );
  }
  for (const error of errors) {
    if (Number.isFinite(error.retryAtMs))
      throttle.cooldownUntil = Math.max(
        throttle.cooldownUntil,
        error.retryAtMs,
      );
  }
  attempts[index].error = errors.map((error) => error.message).join("; ");
  attempts[index].retryAtMs = Math.max(
    throttle.cooldownUntil,
    currentTime + (BACKOFF_MS[attempts[index].count - 1] ?? 0),
  );
}

function recordThrottleSuccess(run, throttle, now) {
  if (now() >= throttle.cooldownUntil)
    throttle.rate = Math.min(run.requestsPerSecond, throttle.rate + 1);
}

function pendingRequestIndexes(requests, outcomes, active) {
  return requests
    .map((_, index) => index)
    .filter((index) => !outcomes[index] && !active.has(index));
}

function nextScheduledRequest(pending, attempts, throttle) {
  pending.sort(
    (a, b) =>
      (attempts[a]?.retryAtMs ?? 0) - (attempts[b]?.retryAtMs ?? 0) || a - b,
  );
  const index = pending[0];
  return {
    index,
    readyAt: Math.max(
      throttle.nextLaunchAt,
      throttle.cooldownUntil,
      attempts[index]?.retryAtMs ?? 0,
    ),
  };
}

async function processProviderRequest({
  index,
  run,
  requests,
  provider,
  updates,
  attempts,
  throttle,
  now,
  persist,
  saveOutcome,
  outcomes,
  timings,
  onThrottleFailure,
  markDirty,
}) {
  const context = requests[index];
  let result;
  const startedAt = now();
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
  } finally {
    timings.providerCalls++;
    timings.providerMs += Math.max(0, now() - startedAt);
  }

  if (result.errors.length) {
    recordThrottleFailure(run, throttle, attempts, index, result.errors, now);
    onThrottleFailure();
    await persist();
    if (attempts[index].count < MAX_ATTEMPTS) return;
  } else {
    recordThrottleSuccess(run, throttle, now);
  }

  await saveOutcome(run, context, index, result, attempts[index].count);
  outcomes[index] = { ...result, attempts: attempts[index].count };
  delete attempts[index];
  markDirty();
  await persist();
}

export function createQuoteWorker({
  store = providerRunStore,
  updates = { convert: updateConversion, send: updateSend },
  expectedProvider,
  now = Date.now,
  sleep = (ms, signal) => wait(ms, undefined, { signal }),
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

    const concurrency = MAX_CONCURRENT_REQUESTS;
    const active = new Map();
    const attempts = structuredClone(run.attempts);
    const throttle = createThrottle(run, now);
    const timings = {
      providerCalls: 0,
      providerMs: 0,
      stateWrites: 0,
      stateWriteMs: 0,
      stateQueueMs: 0,
      snapshotWrites: 0,
      snapshotWriteMs: 0,
      concurrencyWaitMs: 0,
      peakInFlight: 0,
      ...run.timings,
    };
    let persistence = Promise.resolve();
    let failure;
    let slotWait;
    // Serialize state writes so concurrent completions cannot overwrite newer attempts/cooldowns.
    const persist = () => {
      const queuedAt = now();
      const write = persistence.then(async () => {
        const startedAt = now();
        timings.stateQueueMs += Math.max(0, startedAt - queuedAt);
        try {
          await store.recordState(run, structuredClone(attempts), {
            ...throttle,
          });
        } finally {
          timings.stateWrites++;
          timings.stateWriteMs += Math.max(0, now() - startedAt);
        }
      });
      persistence = write.catch(() => {});
      return write;
    };
    const saveOutcome = async (...args) => {
      const startedAt = now();
      try {
        await store.saveOutcome(...args);
      } finally {
        timings.snapshotWrites++;
        timings.snapshotWriteMs += Math.max(0, now() - startedAt);
      }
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
        run = await store.checkpoint(run, requests, outcomes.slice(), {
          ...timings,
        });
        lastCheckpoint = now();
      };

      while (!failure) {
        if (dirty && now() - lastCheckpoint >= CHECKPOINT_MS)
          await checkpoint();
        const pending = pendingRequestIndexes(requests, outcomes, active);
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
          await saveOutcome(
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
        const { index, readyAt } = nextScheduledRequest(
          pending,
          attempts,
          throttle,
        );
        if (
          !active.size &&
          throttle.cooldownUntil - now() > MAX_INLINE_COOLDOWN_MS
        )
          break;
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
          if (failure || now() < throttle.cooldownUntil) {
            attempts[index].count--;
            await persist();
            continue;
          }
          throttle.nextLaunchAt = now() + 1000 / throttle.rate;
          const task = processProviderRequest({
            index,
            run,
            requests,
            provider,
            updates,
            attempts,
            throttle,
            now,
            persist,
            saveOutcome,
            outcomes,
            timings,
            onThrottleFailure: () => {
              if (slotWait && throttle.cooldownUntil > now())
                slotWait.end = Math.min(slotWait.end, now());
            },
            markDirty: () => {
              dirty = true;
            },
          })
            .catch((error) => {
              failure ??= error;
            })
            .finally(() => active.delete(index));
          active.set(index, task);
          timings.peakInFlight = Math.max(timings.peakInFlight, active.size);
          continue;
        }
        const wakeAt = Math.min(
          lastCheckpoint + CHECKPOINT_MS,
          index !== undefined && active.size < concurrency ? readyAt : Infinity,
        );
        const waitStartedAt = now();
        const waitingForSlot =
          index !== undefined && active.size >= concurrency;
        if (waitingForSlot)
          slotWait = {
            start: Math.max(waitStartedAt, readyAt),
            end: Infinity,
          };
        const controller = new AbortController();
        try {
          await Promise.race([
            ...active.values(),
            sleep(Math.max(1, wakeAt - now()), controller.signal),
          ]);
        } finally {
          controller.abort();
          if (slotWait) {
            timings.concurrencyWaitMs += Math.max(
              0,
              Math.min(now(), slotWait.end) - slotWait.start,
            );
            slotWait = undefined;
          }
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
