import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createQuoteWorker,
  ContinueProviderRun,
  queueRetry,
} from "../lib/jobs/quote-worker.js";
import { providerRequests } from "../lib/jobs/quote-plan.js";

const runId = "0123456789abcdef01234567";
const message = { runId, provider: "Wise" };
function setup({
  amounts = [100, 200, 300, 400, 500],
  rate = 2,
  update,
  budgetMs,
} = {}) {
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
    nextIndex: 0,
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
  const saved = new Map();
  const calls = [];
  let time = 0;
  const clone = (value) => structuredClone(value);
  const store = {
    run: async () => clone(run),
    claim: async () => {
      if (run.status !== "queued") return null;
      run.status = "running";
      return clone(run);
    },
    recordAttempts: async (_, attempts) => {
      run.attempts = clone(attempts);
    },
    outcomes: async (_, contexts, start) =>
      contexts.map((_, offset) => saved.get(start + offset) ?? null),
    saveOutcome: async (_, context, index, result, attempts) => {
      if (!saved.has(index)) saved.set(index, { ...clone(result), attempts });
    },
    completeBatch: async (_, contexts, start) => {
      const outcomes = contexts.map((_, offset) => saved.get(start + offset));
      assert.ok(outcomes.every(Boolean));
      const failed = outcomes.filter((outcome) => outcome.errors.length).length;
      run.nextIndex = start + contexts.length;
      run.attempts = {};
      run.progress.completed += contexts.length;
      run.progress.pending -= contexts.length;
      run.progress.failed += failed;
      run.progress.succeeded += contexts.length - failed;
      run.quotesRetrieved += outcomes.reduce(
        (sum, outcome) => sum + outcome.quotes.length,
        0,
      );
      run.batches.push({ start, failed });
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
    now: () => time,
    sleep: async (ms) => {
      time += ms;
    },
    budgetMs,
    updates: {
      convert: async (context) => {
        calls.push({ amount: context.amount, at: time });
        return update ? update(context, success, saved) : success(context);
      },
    },
  });
  return {
    store,
    worker,
    saved,
    calls,
    run: () => clone(run),
    setRun: (change) => Object.assign(run, change),
  };
}

test("configured batches run concurrently and launches stay within requests per second", async () => {
  let active = 0;
  let peak = 0;
  const s = setup({
    update: async (context, success) => {
      active++;
      peak = Math.max(peak, active);
      await Promise.resolve();
      active--;
      return success(context);
    },
  });
  await s.worker(message);
  assert.equal(peak, 2);
  assert.deepEqual(
    s.calls.map((call) => call.at),
    [1000, 1000, 2000, 2000, 3000],
  );
  assert.equal(s.run().status, "success");
  assert.equal(s.run().quotesRetrieved, 5);
  assert.equal(s.run().progress.pending, 0);
});

test("provider failures back off to exactly three attempts and retain successes", async () => {
  const s = setup({
    amounts: [100, 200],
    update: async (context, success) => {
      if (context.amount === 200) throw new Error("HTTP 429");
      return success(context);
    },
  });
  await s.worker(message);
  assert.deepEqual(
    s.calls.map((call) => [call.amount, call.at]),
    [
      [100, 1000],
      [200, 1000],
      [200, 6000],
      [200, 16000],
    ],
  );
  assert.equal(s.run().status, "partial");
  assert.equal(s.run().progress.failed, 1);
  assert.equal(s.saved.get(1).attempts, 3);
  assert.equal(s.saved.get(1).errors[0].message, "HTTP 429");
});

test("all failures finish failed and empty quote responses also fail", async () => {
  const s = setup({
    amounts: [100],
    update: async (context) => ({ ...context, quotes: [], errors: [] }),
  });
  await s.worker(message);
  assert.equal(s.calls.length, 3);
  assert.equal(s.run().status, "failed");
  assert.match(s.saved.get(0).errors[0].message, /no quotes/);
});

test("a response is saved while a slower request in the same batch is still pending", async () => {
  let release;
  const slow = new Promise((resolve) => {
    release = resolve;
  });
  const s = setup({
    amounts: [100, 200],
    update: async (context, success) => {
      if (context.amount === 200) await slow;
      return success(context);
    },
  });
  const running = s.worker(message);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(s.saved.size, 1);
  assert.equal(s.run().progress.completed, 0);
  release();
  await running;
  assert.equal(s.saved.size, 2);
});

test("time budget redelivers the same provider run from its next batch", async () => {
  const s = setup({ budgetMs: 1000 });
  await assert.rejects(s.worker(message), ContinueProviderRun);
  assert.equal(s.run().nextIndex, 2);
  await assert.rejects(s.worker(message), ContinueProviderRun);
  assert.equal(s.run().nextIndex, 4);
  await s.worker(message);
  assert.equal(s.calls.length, 5);
  assert.equal(s.run().status, "success");
  await s.worker(message);
  assert.equal(s.calls.length, 5);
});

test("lost storage acknowledgement reuses saved results without fetching again", async () => {
  const s = setup({ amounts: [100, 200] });
  const save = s.store.saveOutcome;
  let fail = true;
  s.store.saveOutcome = async (...args) => {
    await save(...args);
    if (fail) {
      fail = false;
      throw new Error("Lost acknowledgement");
    }
  };
  await assert.rejects(s.worker(message), /Lost acknowledgement/);
  assert.equal(s.saved.size, 2);
  await s.worker(message);
  assert.equal(s.calls.length, 2);
  assert.equal(s.run().quotesRetrieved, 2);
});

test("attempt counts survive interruptions and never reset on redelivery", async () => {
  const s = setup({ amounts: [100] });
  s.setRun({ attempts: { 0: { count: 3, error: "Interrupted HTTP 503" } } });
  await s.worker(message);
  assert.equal(s.calls.length, 0);
  assert.equal(s.run().status, "failed");
  assert.equal(s.saved.get(0).errors[0].message, "Interrupted HTTP 503");
});

test("messages cannot process another provider or accept old job payloads", async () => {
  const s = setup();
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

test("continuation inside a retrying batch preserves attempt limits and backoff", async () => {
  const s = setup({
    amounts: [100],
    budgetMs: 1000,
    update: async () => {
      throw new Error("HTTP 503");
    },
  });
  await assert.rejects(s.worker(message), ContinueProviderRun);
  assert.equal(s.run().attempts[0].count, 1);
  await assert.rejects(s.worker(message), ContinueProviderRun);
  assert.equal(s.run().attempts[0].count, 2);
  await s.worker(message);
  assert.deepEqual(
    s.calls.map((call) => call.at),
    [1000, 6000, 16000],
  );
  assert.equal(s.run().status, "failed");
});
