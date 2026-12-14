import { test } from "node:test";
import assert from "node:assert/strict";

// A transaction-boundary fake: force failures after snapshot insertion and
// verify a retry cannot leave partial job/counter writes or duplicate rows.
const runId = "0123456789abcdef01234567";
const context = {
  mode: "convert",
  senderCountry: "GB",
  sourceCurrency: "GBP",
  currency: "EUR",
  amount: 100,
};
let data;
let failMetrics = false;
let activeSession;
function field(document, path) {
  return path.split(".").reduce((value, key) => value?.[key], document);
}
function set(document, path, value) {
  const keys = path.split(".");
  const last = keys.pop();
  const parent = keys.reduce((value, key) => (value[key] ??= {}), document);
  parent[last] = value;
}
function apply(document, update) {
  for (const [path, value] of Object.entries(update.$set ?? {}))
    set(document, path, value);
  for (const path of Object.keys(update.$unset ?? {})) {
    const keys = path.split(".");
    const last = keys.pop();
    delete keys.reduce((value, key) => value[key], document)[last];
  }
  for (const [path, value] of Object.entries(update.$inc ?? {}))
    set(document, path, (field(document, path) ?? 0) + value);
  for (const [path, value] of Object.entries(update.$min ?? {}))
    set(document, path, Math.min(field(document, path) ?? Infinity, value));
  for (const [path, value] of Object.entries(update.$max ?? {}))
    set(document, path, Math.max(field(document, path) ?? -Infinity, value));
  for (const [path, value] of Object.entries(update.$push ?? {}))
    set(
      document,
      path,
      [...field(document, path), ...value.$each].slice(0, value.$slice),
    );
}
const db = {
  collection(name) {
    return {
      async findOneAndUpdate(filter, update, options) {
        assert.equal(options.session, activeSession);
        if (name === "quote_jobs") {
          if (
            !Object.entries(filter).every(
              ([path, value]) => field(data.jobs[filter._id], path) === value,
            )
          )
            return null;
          apply(data.jobs[filter._id], update);
          return structuredClone(data.jobs[filter._id]);
        }
        assert.equal(name, "cron_runs");
        assert.equal(filter._id.toString(), runId);
        apply(data.run, update);
        return structuredClone(data.run);
      },
      async insertOne(document, options) {
        assert.equal(options.session, activeSession);
        assert.equal(name, "conversion_snapshots");
        data.snapshots.push(document);
      },
      async updateOne(filter, update, options) {
        assert.equal(options.session, activeSession);
        if (name === "quote_metrics") {
          if (failMetrics) throw new Error("Injected metrics failure");
          data.dataPoints += update.$inc.dataPoints;
        } else {
          assert.equal(name, "cron_runs");
          apply(data.run, update);
        }
      },
    };
  },
};
globalThis.fxMongo = {
  connection: Promise.resolve({
    db: () => db,
    startSession() {
      const session = {
        async withTransaction(callback) {
          activeSession = session;
          const before = structuredClone(data);
          try {
            return await callback();
          } catch (error) {
            data = before;
            throw error;
          }
        },
        async endSession() {
          activeSession = null;
        },
      };
      return session;
    },
  }),
};
const { quoteJobStore } = await import("../lib/db/quote-job-store.js");

function outcome(provider) {
  return {
    ...context,
    fetchedAt: "2026-12-14T12:00:00.000Z",
    quotes: [
      {
        provider,
        rate: 1.2,
        feeGbp: 0,
        sourceAmount: 100,
        receivedAmount: 120,
      },
    ],
    errors: [],
    providerResults: [
      {
        provider,
        status: "success",
        durationMs: 10,
        startedAtMs: 100,
        completedAtMs: 110,
      },
    ],
  };
}

test("snapshot, completion and counters roll back together; replay commits exactly once", async (t) => {
  const previous = process.env.MONGODB_URI;
  process.env.MONGODB_URI = "mongodb://unused";
  t.after(() => {
    if (previous === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = previous;
  });
  data = {
    jobs: {
      wise: {
        _id: "wise",
        provider: "Wise",
        status: "running",
        token: "wise-token",
        runId,
        context,
      },
      revolut: {
        _id: "revolut",
        provider: "Revolut",
        status: "running",
        token: "revolut-token",
        runId,
        context,
      },
    },
    run: {
      _id: runId,
      startedAt: new Date(),
      progress: { total: 2, completed: 0, pending: 2, failed: 0 },
      totals: { quotes: { Wise: 0, Revolut: 0, Remitly: 0 }, failures: 0 },
      providerStats: {},
      failures: [],
    },
    snapshots: [],
    dataPoints: 100,
  };
  await quoteJobStore.finish("wise", "Wise", "wise-token", outcome("Wise"));
  assert.equal(data.run.progress.completed, 1);
  assert.equal(
    data.snapshots.length,
    1,
    "Wise saves immediately while Revolut is still running",
  );

  failMetrics = true;
  await assert.rejects(
    quoteJobStore.finish(
      "revolut",
      "Revolut",
      "revolut-token",
      outcome("Revolut"),
    ),
    /Injected/,
  );
  assert.equal(data.jobs.revolut.status, "running");
  assert.equal(data.snapshots.length, 1);
  assert.equal(data.run.progress.completed, 1);
  assert.equal(data.dataPoints, 101);

  failMetrics = false;
  await quoteJobStore.finish(
    "revolut",
    "Revolut",
    "revolut-token",
    outcome("Revolut"),
  );
  await quoteJobStore.finish(
    "revolut",
    "Revolut",
    "revolut-token",
    outcome("Revolut"),
  );
  await quoteJobStore.finish("wise", "Wise", "wise-token", outcome("Wise"));
  assert.equal(data.snapshots.length, 2);
  assert.equal(data.snapshots[0].quotes.length, 1);
  assert.equal(data.snapshots[1].quotes.length, 1);
  assert.equal(data.snapshots[0].provider, "Wise");
  assert.equal(data.snapshots[1].provider, "Revolut");
  assert.equal(data.snapshots[0].midMarketRate, 1.2);
  assert.equal(data.dataPoints, 102);
  assert.deepEqual(data.run.progress, {
    total: 2,
    completed: 2,
    pending: 0,
    failed: 0,
  });
  assert.deepEqual(data.run.totals.quotes, { Wise: 1, Revolut: 1, Remitly: 0 });
  assert.equal(data.run.status, "success");
  assert.ok(data.run.completedAt instanceof Date);
});

test("a terminal provider failure neither fails nor delays another provider job", async (t) => {
  const previous = process.env.MONGODB_URI;
  process.env.MONGODB_URI = "mongodb://unused";
  t.after(() => {
    if (previous === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = previous;
  });
  data = {
    jobs: {
      wise: {
        _id: "wise",
        provider: "Wise",
        status: "running",
        token: "wise-token",
        runId,
        context,
      },
      revolut: {
        _id: "revolut",
        provider: "Revolut",
        status: "running",
        token: "revolut-token",
        runId,
        context,
      },
    },
    run: {
      _id: runId,
      startedAt: new Date(),
      progress: { total: 2, completed: 0, pending: 2, failed: 0 },
      totals: { quotes: { Wise: 0, Revolut: 0, Remitly: 0 }, failures: 0 },
      providerStats: {},
      failures: [],
    },
    snapshots: [],
    dataPoints: 0,
  };
  const failure = outcome("Wise");
  failure.quotes = [];
  failure.errors = [{ provider: "Wise", message: "HTTP 403" }];
  failure.providerResults[0].status = "failed";
  await quoteJobStore.finish("wise", "Wise", "wise-token", failure);
  assert.equal(data.jobs.wise.status, "failed");
  assert.equal(data.jobs.revolut.status, "running");
  assert.equal(data.run.progress.pending, 1);
  await quoteJobStore.finish(
    "revolut",
    "Revolut",
    "revolut-token",
    outcome("Revolut"),
  );
  assert.equal(data.jobs.revolut.status, "succeeded");
  assert.equal(data.snapshots.length, 2);
  assert.equal(data.snapshots[1].quotes[0].provider, "Revolut");
  assert.equal(data.run.status, "partial");
  assert.equal(data.run.progress.failed, 1);
  assert.equal(data.dataPoints, 1);
});
