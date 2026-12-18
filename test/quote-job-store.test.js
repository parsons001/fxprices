import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { ObjectId } from "mongodb";

// Standalone database fake: writes are atomic individually and never roll back.
// Faults occur AFTER a write, simulating a lost acknowledgement or process crash.
const runId = "0123456789abcdef01234567";
const context = {
  mode: "convert",
  senderCountry: "GB",
  sourceCurrency: "GBP",
  currency: "EUR",
  amount: 100,
};
let collections;
let failAfter;
let oldUri;
const copy = (value) => {
  if (value instanceof ObjectId) return new ObjectId(value);
  if (value instanceof Date) return new Date(value);
  if (Array.isArray(value)) return value.map(copy);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, copy(v)]),
    );
  return value;
};
const get = (doc, path) =>
  path.split(".").reduce((value, key) => value?.[key], doc);
function set(doc, path, value) {
  const keys = path.split(".");
  const last = keys.pop();
  const parent = keys.reduce((value, key) => (value[key] ??= {}), doc);
  parent[last] = copy(value);
}
const equal = (a, b) =>
  a instanceof ObjectId || b instanceof ObjectId
    ? String(a) === String(b)
    : a === b;
function matches(doc, filter) {
  return Object.entries(filter).every(([key, expected]) => {
    if (key === "$and") return expected.every((entry) => matches(doc, entry));
    if (key === "$or") return expected.some((entry) => matches(doc, entry));
    const actual = get(doc, key);
    if (
      expected &&
      typeof expected === "object" &&
      !(expected instanceof ObjectId) &&
      !(expected instanceof Date)
    ) {
      return Object.entries(expected).every(([op, value]) => {
        if (op === "$ne")
          return Array.isArray(actual)
            ? !actual.includes(value)
            : !equal(actual, value);
        if (op === "$exists") return (actual !== undefined) === value;
        if (op === "$in") return value.includes(actual);
        if (op === "$lte") return actual <= value;
        throw new Error(`Unsupported test filter ${op}`);
      });
    }
    return equal(actual, expected);
  });
}
function apply(doc, update, inserted = false) {
  if (inserted)
    for (const [key, value] of Object.entries(update.$setOnInsert ?? {}))
      set(doc, key, value);
  for (const [key, value] of Object.entries(update.$set ?? {}))
    set(doc, key, value);
  for (const key of Object.keys(update.$unset ?? {})) delete doc[key];
  for (const [key, value] of Object.entries(update.$inc ?? {}))
    set(doc, key, (get(doc, key) ?? 0) + value);
  for (const [key, value] of Object.entries(update.$min ?? {}))
    if (get(doc, key) === undefined || value < get(doc, key))
      set(doc, key, value);
  for (const [key, value] of Object.entries(update.$max ?? {}))
    if (get(doc, key) === undefined || value > get(doc, key))
      set(doc, key, value);
  for (const [key, value] of Object.entries(update.$addToSet ?? {}))
    set(doc, key, [...new Set([...(get(doc, key) ?? []), value])]);
  for (const [key, value] of Object.entries(update.$push ?? {}))
    set(
      doc,
      key,
      [...(get(doc, key) ?? []), ...value.$each].slice(0, value.$slice),
    );
}
function fault(name, method) {
  if (failAfter === `${name}.${method}`) {
    failAfter = null;
    throw new Error("Lost write acknowledgement");
  }
}
const db = {
  collection(name) {
    const rows = (collections[name] ??= []);
    function update(filter, change, options = {}) {
      assert.equal(
        options.session,
        undefined,
        "No transactional session on standalone MongoDB",
      );
      let doc = rows.find((row) => matches(row, filter));
      let inserted = false;
      if (!doc && options.upsert) {
        doc = { _id: copy(filter._id) };
        rows.push(doc);
        inserted = true;
      }
      if (doc) apply(doc, change, inserted);
      return doc;
    }
    return {
      async createIndex() {},
      async findOne(filter) {
        return copy(rows.find((row) => matches(row, filter)) ?? null);
      },
      find(filter) {
        return {
          toArray: async () =>
            rows.filter((row) => matches(row, filter)).map(copy),
        };
      },
      aggregate() {
        return { toArray: async () => [] };
      },
      async insertOne(document) {
        rows.push(copy(document));
        fault(name, "insertOne");
        return { insertedId: document._id };
      },
      async updateOne(filter, change, options) {
        const doc = update(filter, change, options);
        fault(name, "updateOne");
        return { matchedCount: doc ? 1 : 0 };
      },
      async findOneAndUpdate(filter, change, options) {
        const doc = update(filter, change, options);
        fault(name, "findOneAndUpdate");
        return copy(doc);
      },
      async bulkWrite(operations) {
        for (const { updateOne } of operations) {
          update(updateOne.filter, updateOne.update, {
            upsert: updateOne.upsert,
          });
          fault(name, "bulkWrite");
        }
      },
    };
  },
};
globalThis.fxMongo = {
  connection: Promise.resolve({
    db: () => db,
    startSession() {
      assert.fail("Transactions are unsupported");
    },
  }),
};
const { quoteJobStore } = await import("../lib/jobs/quote-job-store.js");

function outcome(provider, failed = false) {
  return {
    ...context,
    fetchedAt: "2026-12-14T12:00:00.000Z",
    quotes: failed
      ? []
      : [
          {
            provider,
            rate: 1.2,
            feeGbp: 0,
            sourceAmount: 100,
            receivedAmount: 120,
          },
        ],
    errors: failed ? [{ provider, message: "HTTP 403" }] : [],
    providerResults: [
      {
        provider,
        status: failed ? "failed" : "success",
        durationMs: 10,
        startedAtMs: 100,
        completedAtMs: 110,
      },
    ],
  };
}
beforeEach(() => {
  oldUri = process.env.MONGODB_URI;
  process.env.MONGODB_URI = "mongodb://unused";
  failAfter = null;
  collections = {
    quote_jobs: ["Wise", "Revolut"].map((provider) => ({
      _id: provider,
      provider,
      runId,
      context,
      token: provider,
      status: "running",
      result: outcome(provider),
    })),
    cron_runs: [
      {
        _id: new ObjectId(runId),
        kind: "queued",
        startedAt: new Date(),
        jobsPrepared: true,
        progress: { total: 2, completed: 0, pending: 2, failed: 0 },
        totals: { quotes: { Wise: 0, Revolut: 0, Remitly: 0 }, failures: 0 },
        providerStats: {},
        failures: [],
      },
    ],
    quote_metrics: [
      { _id: "conversion_snapshots:dataPoints", dataPoints: 100 },
      { _id: "send_snapshots:dataPoints", dataPoints: 0 },
    ],
  };
});
afterEach(() => {
  if (oldUri === undefined) delete process.env.MONGODB_URI;
  else process.env.MONGODB_URI = oldUri;
});

for (const stage of [
  "conversion_snapshots.updateOne",
  "cron_runs.findOneAndUpdate",
  "quote_jobs.updateOne",
]) {
  test(`completion recovers after ${stage} loses its acknowledgement`, async () => {
    failAfter = stage;
    await assert.rejects(
      quoteJobStore.finish("Wise", "Wise", "Wise", outcome("Wise")),
      /Lost write/,
    );
    await quoteJobStore.finish("Wise", "Wise", "Wise", outcome("Wise"));
    await quoteJobStore.finish("Wise", "Wise", "Wise", outcome("Wise"));
    assert.equal(collections.conversion_snapshots.length, 1);
    assert.equal(collections.quote_jobs[0].status, "succeeded");
    assert.equal(collections.quote_jobs[1].status, "running");
    assert.equal(collections.cron_runs[0].progress.completed, 1);
    assert.equal(collections.cron_runs[0].storedQuotes.conversion_snapshots, 1);
    assert.equal(
      collections.quote_metrics[0].dataPoints,
      100,
      "Baseline snapshot count is not incremented by queue jobs",
    );
  });
}

test("concurrent duplicate completion creates one snapshot and counts once", async () => {
  await Promise.all(
    Array.from({ length: 3 }, () =>
      quoteJobStore.finish("Wise", "Wise", "Wise", outcome("Wise")),
    ),
  );
  assert.equal(collections.conversion_snapshots.length, 1);
  assert.equal(collections.cron_runs[0].progress.completed, 1);
  assert.deepEqual(collections.cron_runs[0].completedJobIds, ["Wise"]);
});

test("last-job completion recovers after run finalization fails", async () => {
  await quoteJobStore.finish("Wise", "Wise", "Wise", outcome("Wise"));
  failAfter = "cron_runs.updateOne";
  await assert.rejects(
    quoteJobStore.finish("Revolut", "Revolut", "Revolut", outcome("Revolut")),
    /Lost write/,
  );
  await quoteJobStore.finish(
    "Revolut",
    "Revolut",
    "Revolut",
    outcome("Revolut"),
  );
  const run = collections.cron_runs[0];
  assert.equal(run.status, "success");
  assert.equal(run.progress.pending, 0);
  assert.equal(run.storedQuotes.conversion_snapshots, 2);
  assert.equal(collections.conversion_snapshots.length, 2);
});

test("a failed provider does not prevent a sibling from saving", async () => {
  collections.quote_jobs[0].result = outcome("Wise", true);
  await quoteJobStore.finish("Wise", "Wise", "Wise", outcome("Wise", true));
  assert.equal(collections.quote_jobs[1].status, "running");
  await quoteJobStore.finish(
    "Revolut",
    "Revolut",
    "Revolut",
    outcome("Revolut"),
  );
  assert.equal(collections.cron_runs[0].status, "partial");
  assert.equal(collections.cron_runs[0].progress.failed, 1);
  assert.equal(collections.cron_runs[0].storedQuotes.conversion_snapshots, 1);
});

test("job creation resumes a partially persisted batch without resetting existing jobs", async () => {
  const settings = {
    amounts: [100],
    convertCurrencyPairs: { GB: [{ sourceCurrency: "GBP", currency: "EUR" }] },
    internationalPaymentsCurrencyPairs: {
      GB: [
        { sourceCurrency: "GBP", currency: "EUR", destinationCountry: "ES" },
      ],
    },
  };
  const id = await quoteJobStore.create(["GB"], settings);
  failAfter = "quote_jobs.bulkWrite";
  await assert.rejects(quoteJobStore.pendingJobs(id), /Lost write/);
  const first = collections.quote_jobs.find((job) => job.runId === id);
  first.status = "succeeded";
  first.attempts = 3;
  const pending = await quoteJobStore.pendingJobs(id);
  assert.equal(
    collections.quote_jobs.filter((job) => job.runId === id).length,
    5,
  );
  assert.equal(pending.length, 4);
  assert.equal(first.status, "succeeded");
  assert.equal(first.attempts, 3);
  assert.equal((await quoteJobStore.run(id)).jobsPrepared, true);
});
