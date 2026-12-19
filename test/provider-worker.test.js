import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createQuoteWorker,
  ContinueProviderRun,
  queueRetry,
} from "../lib/jobs/quote-worker.js";
import { providerRequests } from "../lib/jobs/quote-plan.js";
import { summarizeProgress } from "../lib/jobs/provider-run-store.js";

const runId = "0123456789abcdef01234567";
const message = { runId, provider: "Wise" };

function virtualClock() {
  let time = 0;
  const timers = new Set();
  return {
    now: () => time,
    advance: (ms) => {
      time += ms;
    },
    sleep(ms, signal) {
      return new Promise((resolve, reject) => {
        const timer = {
          at: time + ms,
          resolve: () => {
            signal?.removeEventListener("abort", abort);
            resolve();
          },
        };
        const abort = () => {
          timers.delete(timer);
          reject(new Error("Aborted"));
        };
        timers.add(timer);
        signal?.addEventListener("abort", abort, { once: true });
      });
    },
    async run(task) {
      let settled = false,
        error,
        value;
      task.then(
        (result) => {
          value = result;
          settled = true;
        },
        (reason) => {
          error = reason;
          settled = true;
        },
      );
      for (let step = 0; !settled && step < 10000; step++) {
        await new Promise((resolve) => setImmediate(resolve));
        if (settled) break;
        assert.ok(
          timers.size,
          "Scheduler stalled without a timer or active request",
        );
        time = Math.max(
          time,
          Math.min(...[...timers].map((timer) => timer.at)),
        );
        for (const timer of [...timers])
          if (timer.at <= time) {
            timers.delete(timer);
            timer.resolve();
          }
      }
      assert.ok(settled, "Scheduler did not terminate");
      if (error) throw error;
      return value;
    },
  };
}

function setup({ amounts = [100, 200, 300, 400, 500], rate = 2, update } = {}) {
  const clock = virtualClock();
  const configuration = {
    amounts,
    convertCurrencyPairs: { GB: [{ sourceCurrency: "GBP", currency: "EUR" }] },
    internationalPaymentsCurrencyPairs: { GB: [] },
  };
  const requests = providerRequests("Wise", ["GB"], configuration);
  let run = {
    _id: runId,
    provider: "Wise",
    countries: ["GB"],
    configuration,
    requestsPerSecond: rate,
    status: "queued",
    attempts: {},
    batches: [],
    progress: {
      total: requests.length,
      completed: 0,
      succeeded: 0,
      failed: 0,
      pending: requests.length,
    },
    quotesRetrieved: 0,
  };
  const saved = new Map(),
    calls = [],
    checkpoints = [],
    throttleStates = [];
  let active = 0,
    peak = 0;
  const clone = structuredClone;
  const store = {
    run: async () => clone(run),
    claim: async () => {
      if (run.status !== "queued") return null;
      run.status = "running";
      return clone(run);
    },
    recordState: async (_, attempts, throttle) => {
      run.attempts = clone(attempts);
      run.throttle = clone(throttle);
      throttleStates.push({ at: clock.now(), throttle: clone(throttle) });
    },
    outcomes: async (_, contexts, start) =>
      contexts.map((_, offset) => saved.get(start + offset) ?? null),
    saveOutcome: async (_, context, index, result, attempts) => {
      if (!saved.has(index)) saved.set(index, { ...clone(result), attempts });
    },
    checkpoint: async (_, contexts, outcomes, timings) => {
      Object.assign(
        run,
        summarizeProgress(contexts, outcomes, run.requestsPerSecond),
        { timings: clone(timings) },
      );
      checkpoints.push({ at: clock.now(), ...run.progress });
      return clone(run);
    },
    release: async () => {
      run.status = "queued";
    },
    finish: async () => {
      run.status = run.progress.failed
        ? run.progress.succeeded
          ? "partial"
          : "failed"
        : "success";
    },
  };
  const success = (context) => ({
    ...context,
    fetchedAt: new Date().toISOString(),
    quotes: [{ provider: "Wise", rate: 1.2 }],
    errors: [],
  });
  const worker = createQuoteWorker({
    store,
    expectedProvider: "Wise",
    now: clock.now,
    sleep: clock.sleep,
    updates: {
      convert: async (context) => {
        calls.push({ amount: context.amount, at: clock.now() });
        active++;
        peak = Math.max(peak, active);
        try {
          return update
            ? await update(context, success, clock)
            : success(context);
        } finally {
          active--;
        }
      },
    },
  });
  return {
    clock,
    store,
    worker,
    saved,
    calls,
    checkpoints,
    throttleStates,
    execute: () => clock.run(worker(message)),
    run: () => clone(run),
    setRun: (change) => Object.assign(run, change),
    peak: () => peak,
  };
}

test("request starts are evenly spaced while slow requests overlap", async () => {
  const s = setup({
    update: async (context, success, clock) => {
      await clock.sleep(2000);
      return success(context);
    },
  });
  await s.execute();
  assert.deepEqual(
    s.calls.map((call) => call.at),
    [0, 500, 1000, 1500, 2000],
  );
  assert.ok(s.peak() >= 4);
  assert.equal(s.run().status, "success");
});

test("a slow request occupies one slot without blocking faster requests", async () => {
  const s = setup({
    update: async (context, success, clock) => {
      await clock.sleep(context.amount === 100 ? 10000 : 50);
      return success(context);
    },
  });
  await s.execute();
  assert.deepEqual(
    s.calls.map((call) => call.at),
    [0, 500, 1000, 1500, 2000],
  );
  assert.equal(s.peak(), 2);
  assert.ok(
    s.checkpoints.some(
      (checkpoint) => checkpoint.at < 10000 && checkpoint.completed >= 2,
    ),
  );
  assert.equal(s.run().quotesRetrieved, 5);
});

test("configured rate starts requests evenly below the safety cap", async () => {
  const s = setup({
    rate: 10,
    update: async (context, success, clock) => {
      await clock.sleep(1000);
      return success(context);
    },
  });
  await s.execute();
  assert.equal(s.peak(), 5);
  assert.deepEqual(
    s.calls.map((call) => call.at),
    [0, 100, 200, 300, 400],
  );
});

test("a fixed safety cap limits in-flight requests at high configured rates", async () => {
  const s = setup({
    amounts: Array.from({ length: 205 }, (_, i) => i + 1),
    rate: 200,
    update: async (context, success, clock) => {
      await clock.sleep(1000);
      return success(context);
    },
  });
  await s.execute();
  assert.equal(s.peak(), 200);
  assert.equal(s.calls.length, 205);
  assert.equal(s.calls[199].at, 995);
  assert.equal(s.calls[200].at, 1000);
});

test("records provider and database timings in the run checkpoint", async () => {
  const s = setup({
    amounts: [100],
    update: async (context, success, clock) => {
      await clock.sleep(40);
      return success(context);
    },
  });
  const recordState = s.store.recordState;
  s.store.recordState = async (...args) => {
    await s.clock.sleep(20);
    return recordState(...args);
  };
  const saveOutcome = s.store.saveOutcome;
  s.store.saveOutcome = async (...args) => {
    await s.clock.sleep(25);
    return saveOutcome(...args);
  };

  await s.execute();
  assert.deepEqual(s.run().timings, {
    providerCalls: 1,
    providerMs: 40,
    stateWrites: 3,
    stateWriteMs: 60,
    stateQueueMs: 0,
    snapshotWrites: 1,
    snapshotWriteMs: 25,
    concurrencyWaitMs: 0,
    peakInFlight: 1,
  });
});

test("records time queued behind serialized state writes", async () => {
  const s = setup({
    amounts: [100, 200],
    rate: 1000,
    update: async (context, success, clock) => {
      await clock.sleep(context.amount === 100 ? 100 : 90);
      return success(context);
    },
  });
  const recordState = s.store.recordState;
  s.store.recordState = async (...args) => {
    await s.clock.sleep(10);
    return recordState(...args);
  };
  await s.execute();
  assert.equal(s.run().timings.stateQueueMs, 9);
});

test("measures wall time waiting for a concurrency slot", async () => {
  const s = setup({
    amounts: Array.from({ length: 201 }, (_, i) => i + 1),
    rate: 1000,
    update: async (context, success, clock) => {
      await clock.sleep(1000);
      return success(context);
    },
  });
  await s.execute();
  assert.equal(s.run().timings.peakInFlight, 200);
  assert.equal(s.run().timings.concurrencyWaitMs, 800);
  assert.equal(s.run().timings.providerCalls, 201);
});

test("does not count a new cooldown as concurrency wait", async () => {
  let limited = false;
  const s = setup({
    amounts: Array.from({ length: 201 }, (_, i) => i + 1),
    rate: 1000,
    update: async (context, success, clock) => {
      if (context.amount === 1 && !limited) {
        limited = true;
        await clock.sleep(300);
        throw Object.assign(new Error("HTTP 429"), { status: 429 });
      }
      await clock.sleep(1000);
      return success(context);
    },
  });
  const recordState = s.store.recordState;
  s.store.recordState = async (...args) => {
    if (args[2].cooldownUntil > s.clock.now()) await s.clock.sleep(50);
    return recordState(...args);
  };
  await s.execute();
  assert.equal(s.run().timings.concurrencyWaitMs, 100);
});

test("ordinary failures back off three attempts without blocking fresh requests", async () => {
  const s = setup({
    amounts: [100, 200, 300],
    update: async (context, success) => {
      if (context.amount === 100) throw new Error("HTTP 503");
      return success(context);
    },
  });
  await s.execute();
  assert.deepEqual(
    s.calls.map((call) => [call.amount, call.at]),
    [
      [100, 0],
      [200, 500],
      [300, 1000],
      [100, 5000],
      [100, 15000],
    ],
  );
  assert.equal(s.run().status, "partial");
  assert.equal(s.saved.get(0).attempts, 3);
});

test("429 pauses all launches and halves the rate even without Retry-After", async () => {
  let limited = false;
  const s = setup({
    update: async (context, success) => {
      if (!limited) {
        limited = true;
        throw Object.assign(new Error("HTTP 429"), { status: 429 });
      }
      return success(context);
    },
  });
  await s.execute();
  assert.equal(s.calls[1].at, 5000);
  assert.ok(
    s.throttleStates.some(
      ({ at, throttle }) => throttle.rate === 1 && throttle.cooldownUntil > at,
    ),
  );
  assert.equal(s.run().throttle.rate, 2);
  assert.ok(s.calls.slice(1).every((call) => call.at >= 5000));
});

test("simultaneous 429s extend cooldown without repeated rate reductions", async () => {
  let count = 0;
  const s = setup({
    rate: 10,
    update: async (context, success, clock) => {
      const attempt = ++count;
      if (attempt <= 3) {
        await clock.sleep(1000);
        throw Object.assign(new Error("HTTP 429"), {
          status: 429,
          retryAtMs: clock.now() + 6000,
        });
      }
      return success(context);
    },
  });
  await s.execute();
  assert.ok(
    s.throttleStates.some(
      ({ at, throttle }) => throttle.rate === 5 && throttle.cooldownUntil > at,
    ),
  );
  const activeCooldownRates = s.throttleStates
    .filter(({ at, throttle }) => throttle.cooldownUntil > at)
    .map(({ throttle }) => throttle.rate);
  assert.ok(activeCooldownRates.every((rate) => rate === 5));
  assert.ok(s.run().throttle.rate >= 5);
  assert.ok(s.run().throttle.rate <= 10);
  assert.ok(
    s.calls.filter((call) => call.at >= 1000).every((call) => call.at >= 7200),
  );
});

test("rate recovers after successful responses following cooldown, up to its ceiling", async () => {
  let limited = false;
  const s = setup({
    rate: 4,
    amounts: Array.from({ length: 80 }, (_, i) => i + 1),
    update: async (context, success) => {
      if (!limited) {
        limited = true;
        throw Object.assign(new Error("HTTP 429"), { status: 429 });
      }
      return success(context);
    },
  });
  s.setRun({
    throttle: {
      rate: 4,
      cooldownUntil: 0,
      successes: 8,
      recoverySince: 0,
    },
  });
  await s.execute();
  assert.equal(s.run().throttle.rate, 4);
  assert.equal(s.run().throttle.successes, undefined);
  assert.equal(s.run().throttle.recoverySince, undefined);
});

test("long Retry-After persists cooldown without consuming attempts", async () => {
  let limited = false;
  const s = setup({
    amounts: [100, 200],
    update: async (context, success) => {
      if (!limited) {
        limited = true;
        throw Object.assign(new Error("HTTP 429"), {
          status: 429,
          retryAtMs: 600000,
        });
      }
      return success(context);
    },
  });
  await assert.rejects(
    s.execute(),
    (error) =>
      error instanceof ContinueProviderRun && error.afterSeconds === 300,
  );
  assert.equal(s.run().throttle.cooldownUntil, 600000);
  assert.equal(s.run().attempts[0].count, 1);
  assert.equal(s.run().timings.providerCalls, 1);
  await assert.rejects(s.execute(), ContinueProviderRun);
  assert.equal(s.calls.length, 1);
  s.clock.advance(600000);
  await s.execute();
  assert.equal(s.run().status, "success");
  assert.equal(s.run().timings.providerCalls, 3);
  assert.ok(s.calls.slice(1).every((call) => call.at >= 600000));
});

test("worker processes a run beyond the former work budget", async () => {
  const s = setup({
    amounts: [100, 200],
    rate: 0.005,
  });
  await s.execute();
  assert.equal(s.calls.length, 2);
  assert.ok(s.clock.now() > 150_000);
  assert.equal(s.run().status, "success");
});

test("lost save acknowledgement reuses durable results and does not count twice", async () => {
  const s = setup({ amounts: [100] });
  const save = s.store.saveOutcome;
  let fail = true;
  s.store.saveOutcome = async (...args) => {
    await save(...args);
    if (fail) {
      fail = false;
      throw new Error("Lost acknowledgement");
    }
  };
  await assert.rejects(s.execute(), /Lost acknowledgement/);
  await s.execute();
  assert.equal(s.calls.length, 1);
  assert.equal(s.run().quotesRetrieved, 1);
});

test("interrupted final attempts are failed without a fourth request", async () => {
  const s = setup({ amounts: [100] });
  s.setRun({ attempts: { 0: { count: 3, error: "HTTP 503" } } });
  await s.execute();
  assert.equal(s.calls.length, 0);
  assert.equal(s.run().status, "failed");
});

test("empty responses fail after three attempts and invalid messages cannot select another provider", async () => {
  const s = setup({
    amounts: [100],
    update: async (context) => ({ ...context, quotes: [], errors: [] }),
  });
  await s.execute();
  assert.equal(s.calls.length, 3);
  assert.equal(s.run().status, "failed");
  await assert.rejects(
    s.worker({ ...message, provider: "Revolut" }),
    /Invalid/,
  );
  await assert.rejects(
    s.worker({ provider: "Wise", jobIds: ["old"] }),
    /Invalid/,
  );
  assert.deepEqual(queueRetry(new ContinueProviderRun("next", 1)), {
    afterSeconds: 1,
  });
});
