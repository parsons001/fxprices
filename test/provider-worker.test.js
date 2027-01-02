import { test } from "node:test";
import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import { createQuoteWorker } from "../lib/jobs/quote-worker.js";

const runId = "0123456789abcdef01234567";

function virtualClock() {
  let time = 0;
  const timers = new Set();
  return {
    now: () => time,
    sleep: (ms) =>
      new Promise((resolve) => timers.add({ at: time + ms, resolve })),
    async run(task) {
      let settled = false;
      let failure;
      task.then(
        () => {
          settled = true;
        },
        (error) => {
          failure = error;
          settled = true;
        },
      );
      for (let step = 0; !settled && step < 10000; step++) {
        await new Promise((resolve) => setImmediate(resolve));
        if (settled) break;
        assert.ok(timers.size, "Worker stalled without a timer");
        time = Math.max(
          time,
          Math.min(...[...timers].map((timer) => timer.at)),
        );
        for (const timer of [...timers]) {
          if (timer.at <= time) {
            timers.delete(timer);
            timer.resolve();
          }
        }
      }
      assert.ok(settled, "Worker did not terminate");
      if (failure) throw failure;
    },
  };
}

function setup({
  amounts = [100, 200, 300, 400, 500],
  rate = 2,
  update,
  sendPairs = [],
  spendPairs = [],
  write,
} = {}) {
  const clock = virtualClock();
  const run = {
    _id: runId,
    refreshId: "refresh",
    provider: "Wise",
    countries: ["GB"],
    configuration: {
      amounts,
      convertCurrencyPairs: {
        GB: [{ sourceCurrency: "GBP", currency: "EUR" }],
      },
      internationalPaymentsCurrencyPairs: { GB: sendPairs },
      cardCurrencyPairs: { GB: spendPairs },
    },
    requestsPerSecond: rate,
    status: "queued",
    quotesRetrieved: 0,
    batches: [],
  };
  const calls = [];
  const writes = [];
  const states = [];
  let active = 0;
  let peak = 0;
  const store = {
    run: async () => structuredClone(run),
    update: async (_, values) => {
      Object.assign(run, structuredClone(values));
      states.push(structuredClone(run));
    },
  };
  const database = async () => ({
    collection: (name) => ({
      bulkWrite: async (operations, options) => {
        if (write) await write(name, operations);
        writes.push({ name, operations, options });
      },
    }),
  });
  const fetchQuote = async (context) => {
    calls.push({ amount: context.amount, mode: context.mode, at: clock.now() });
    active++;
    peak = Math.max(peak, active);
    try {
      if (update) await update(context, clock);
      return {
        ...context,
        fetchedAt: new Date().toISOString(),
        quotes: [{ provider: "Wise", rate: 1.2 }],
        errors: [],
      };
    } finally {
      active--;
    }
  };
  const worker = createQuoteWorker({
    store,
    database,
    updates: { convert: fetchQuote, send: fetchQuote, spend: fetchQuote },
    expectedProvider: "Wise",
    now: clock.now,
    sleep: clock.sleep,
  });
  return {
    run,
    worker,
    clock,
    calls,
    writes,
    states,
    peak: () => peak,
    execute: () => clock.run(worker({ runId, provider: "Wise" })),
  };
}

test("paces requests and saves each completed batch", async () => {
  const s = setup();
  await s.execute();
  assert.deepEqual(
    s.calls.map((call) => call.at),
    [0, 500, 1000, 1500, 2000],
  );
  assert.deepEqual(
    s.writes.map((write) => write.operations.length),
    [2, 2, 1],
  );
  assert.deepEqual(
    s.run.batches.map(({ total, succeeded, failed, status }) => ({
      total,
      succeeded,
      failed,
      status,
    })),
    [
      { total: 2, succeeded: 2, failed: 0, status: "success" },
      { total: 2, succeeded: 2, failed: 0, status: "success" },
      { total: 1, succeeded: 1, failed: 0, status: "success" },
    ],
  );
  assert.equal(s.run.quotesRetrieved, 5);
  assert.equal(s.run.status, "success");
  assert.ok(s.run.completedAt);
  assert.ok(s.states.some((state) => state.batches[0]?.status === "running"));
  const operation = s.writes[0].operations[0].updateOne;
  assert.equal(operation.upsert, true);
  assert.equal(operation.update.$set.runId, "refresh");
  assert.equal("requestIndex" in operation.update.$set, false);
});

test("mid-market worker saves available rates and reports missing pairs", async (t) => {
  const previousToken = process.env.WISE_API_TOKEN;
  process.env.WISE_API_TOKEN = "test-token";
  t.after(() => {
    if (previousToken === undefined) delete process.env.WISE_API_TOKEN;
    else process.env.WISE_API_TOKEN = previousToken;
  });
  let fetchCount = 0;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    fetchCount++;
    assert.equal(url, "https://api.wise.com/2026Q4/rates");
    assert.equal(options.headers.Authorization, "Bearer test-token");
    return Response.json([
      {
        source: "GBP",
        target: "EUR",
        rate: 1.2,
        time: "2027-01-02T02:00:00+0000",
      },
    ]);
  });
  const run = {
    _id: new ObjectId(runId),
    refreshId: "refresh",
    provider: "Mid-market",
    countries: ["GB"],
    configuration: {
      convertCurrencyPairs: {
        GB: [{ sourceCurrency: "GBP", currency: "EUR" }],
      },
      internationalPaymentsCurrencyPairs: {
        GB: [
          { sourceCurrency: "GBP", currency: "EUR", destinationCountry: "ES" },
          { sourceCurrency: "GBP", currency: "USD", destinationCountry: "US" },
        ],
      },
      cardCurrencyPairs: { GB: [] },
    },
    requestsPerSecond: 1,
    status: "queued",
    quotesRetrieved: 0,
    batches: [],
  };
  const writes = [];
  const store = {
    run: async () => run,
    update: async (_, values) => Object.assign(run, values),
  };
  const database = async () => ({
    collection: (name) => ({
      bulkWrite: async (operations) => writes.push({ name, operations }),
    }),
  });
  const worker = createQuoteWorker({
    store,
    database,
    expectedProvider: "Mid-market",
    sleep: async () => {},
  });

  await worker({ runId: String(run._id), provider: "Mid-market" });

  assert.equal(fetchCount, 1);
  assert.equal(run.status, "partial");
  assert.equal(run.quotesRetrieved, 1);
  assert.equal(run.batches[0].status, "partial");
  assert.equal(run.batches[0].succeeded, 1);
  assert.equal(run.batches[0].failed, 0);
  assert.deepEqual(
    run.batches[0].failures.map(({ sourceCurrency, currency, reason }) => [
      sourceCurrency,
      currency,
      reason,
    ]),
    [["GBP", "USD", "Wise rate missing for GBP:USD"]],
  );
  assert.equal(writes.length, 1);
  assert.equal(writes[0].name, "mid_market_rates");
  const rates = writes[0].operations.map(({ updateOne }) => updateOne);
  assert.deepEqual(
    rates.map(({ filter, update }) => [
      filter.runId,
      filter.sourceCurrency,
      filter.currency,
      update.$set.rate,
    ]),
    [["refresh", "GBP", "EUR", 1.2]],
  );
  assert.ok(rates.every(({ update }) => update.$set.provider === "Mid-market"));
  assert.ok(
    rates.every(({ update }) => update.$set.providerRunId.equals(run._id)),
  );
});

test("waits for the batch to finish before starting the next one", async () => {
  const s = setup({
    amounts: [100, 200, 300],
    update: async (context, clock) => {
      if (context.amount === 100) await clock.sleep(2000);
    },
  });
  await s.execute();
  assert.deepEqual(
    s.calls.map((call) => call.at),
    [0, 500, 2000],
  );
  assert.deepEqual(
    s.writes.map((write) => write.operations.length),
    [2, 1],
  );
});

test("limits concurrent requests within a batch", async () => {
  const s = setup({
    amounts: Array.from({ length: 205 }, (_, i) => i + 1),
    rate: 1000,
    update: async (_, clock) => clock.sleep(1000),
  });
  await s.execute();
  assert.equal(s.peak(), 200);
  assert.equal(s.calls[200].at, 1000);
  assert.equal(s.calls.length, 205);
});

test("records provider errors once without retrying or pausing", async () => {
  const s = setup({
    amounts: [100, 200, 300],
    rate: 2,
    update: async (context) => {
      if (context.amount === 100)
        throw Object.assign(new Error("HTTP 429"), { status: 429 });
    },
  });
  await s.execute();
  assert.deepEqual(
    s.calls.map((call) => [call.amount, call.at]),
    [
      [100, 0],
      [200, 500],
      [300, 1000],
    ],
  );
  assert.equal(s.run.status, "partial");
  assert.equal(s.run.quotesRetrieved, 2);
  assert.equal(s.run.batches[0].failed, 1);
  assert.equal(s.run.batches[0].failures[0].reason, "HTTP 429");
  const saved = s.writes[0].operations[0].updateOne.update.$set;
  assert.equal(saved.errors[0].httpStatus, 429);
});

test("saves mixed-mode batches to their respective collections", async () => {
  const s = setup({
    amounts: [100],
    rate: 10,
    sendPairs: [
      { sourceCurrency: "GBP", currency: "USD", destinationCountry: "US" },
    ],
    spendPairs: [{ sourceCurrency: "USD", currency: "GBP" }],
  });
  await s.execute();
  assert.deepEqual(
    s.writes.map((write) => write.name),
    ["conversion_snapshots", "send_snapshots", "spend_snapshots"],
  );
  assert.equal(s.run.quotesRetrieved, 3);
});

test("surfaces snapshot write failures and validates queue messages", async () => {
  const s = setup({
    amounts: [100],
    write: async () => {
      throw new Error("Database unavailable");
    },
  });
  await assert.rejects(s.execute(), /Database unavailable/);
  assert.equal(s.run.status, "running");
  await assert.rejects(
    s.worker({ runId, provider: "Revolut" }),
    /Invalid provider run message/,
  );
});
