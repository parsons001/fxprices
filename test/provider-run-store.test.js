import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import {
  createProviderRunStore,
  summarizeProgress,
} from "../lib/jobs/provider-run-store.js";
let collections;
let failAfter;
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
        if (op === "$in") return value.some((entry) => equal(actual, entry));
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
    set(doc, key, [...(get(doc, key) ?? []), copy(value)]);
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
      if (
        doc &&
        name === "provider_runs" &&
        change.$set?.status === "running" &&
        rows.some(
          (row) =>
            row !== doc &&
            row.provider === doc.provider &&
            row.status === "running",
        )
      )
        throw Object.assign(new Error("Duplicate running provider"), {
          code: 11000,
        });
      if (doc) apply(doc, change, inserted);
      return doc;
    }
    return {
      async createIndex() {},
      async findOne(filter, options = {}) {
        const found = rows.filter((row) => matches(row, filter));
        if (options.sort?.throttleUpdatedAt)
          found.sort((a, b) => b.throttleUpdatedAt - a.throttleUpdatedAt);
        return copy(found[0] ?? null);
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
      async updateMany(filter, change) {
        for (const row of rows.filter((row) => matches(row, filter)))
          apply(row, change);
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

const store = createProviderRunStore(async () => db);
const settings = {
  amounts: [100],
  convertCurrencyPairs: { GB: [{ sourceCurrency: "GBP", currency: "EUR" }] },
  internationalPaymentsCurrencyPairs: {
    GB: [{ sourceCurrency: "GBP", currency: "USD", destinationCountry: "US" }],
  },
};
const context = {
  mode: "convert",
  senderCountry: "GB",
  sourceCurrency: "GBP",
  currency: "EUR",
  amount: 100,
};
const outcome = (failed = false) => ({
  ...context,
  fetchedAt: new Date().toISOString(),
  quotes: failed ? [] : [{ provider: "Wise", rate: 1.2, receivedAmount: 120 }],
  errors: failed ? [{ provider: "Wise", message: "HTTP 429" }] : [],
});

test("reporting batch size matches configured requests per second", () => {
  const contexts = Array.from({ length: 23 }, (_, amount) => ({
    ...context,
    amount,
  }));
  const batches = summarizeProgress(contexts, Array(23).fill(null), 10).batches;
  assert.deepEqual(
    batches.map(({ start, total }) => [start, total]),
    [
      [0, 10],
      [10, 10],
      [20, 3],
    ],
  );
});

beforeEach(() => {
  collections = {};
  failAfter = null;
});

async function claimed() {
  const run = await store.create("Wise", ["GB"], settings, "refresh");
  return store.claim(String(run._id), "Wise");
}

test("provider run plans requests up front and snapshots the rate and context", async () => {
  const run = await store.create("Wise", ["GB"], settings, "refresh");
  assert.equal(run.progress.total, 2);
  assert.equal(run.requestsPerSecond, 10);
  assert.equal(run.maxConcurrentRequests, undefined);
  assert.equal(run.reason, undefined);
  assert.equal(run.provider, "Wise");
  assert.equal(collections.provider_runs.length, 1);
  assert.equal(Object.keys(collections).length, 1);
});

test("overlapping runs for the same provider cannot both claim; other providers can", async () => {
  const a = await claimed();
  const b = await store.create("Wise", ["GB"], settings, "other");
  assert.equal(await store.claim(String(b._id), "Wise"), null);
  const c = await store.create("Revolut", ["GB"], settings, "other");
  assert.ok(await store.claim(String(c._id), "Revolut"));
  await store.release(a);
  assert.ok(await store.claim(String(b._id), "Wise"));
});

test("expired claims are recoverable without resetting attempts", async () => {
  const run = await claimed();
  await store.recordState(
    run,
    { 0: { count: 2 } },
    { rate: 2, cooldownUntil: 10000 },
  );
  collections.provider_runs[0].leaseUntil = new Date(0);
  const resumed = await store.claim(String(run._id), "Wise");
  assert.notEqual(resumed.token, run.token);
  assert.equal(resumed.attempts[0].count, 2);
  assert.equal(resumed.throttle.cooldownUntil, 10000);
  await assert.rejects(store.recordState(run, {}, {}), /ownership/);
});

test("lost snapshot acknowledgement does not duplicate a saved response", async () => {
  const run = await claimed();
  failAfter = "conversion_snapshots.updateOne";
  await assert.rejects(
    store.saveOutcome(run, context, 0, outcome(), 1),
    /Lost write/,
  );
  await store.saveOutcome(run, context, 0, outcome(), 1);
  assert.equal(collections.conversion_snapshots.length, 1);
  const [saved] = await store.outcomes(run, [context], 0);
  assert.equal(saved.runId, "refresh");
  assert.equal(saved.providerRunId, String(run._id));
});

test("lost batch acknowledgement cannot increment progress twice", async () => {
  const run = await claimed();
  await store.saveOutcome(run, context, 0, outcome(), 1);
  failAfter = "provider_runs.updateOne";
  await assert.rejects(
    store.checkpoint(run, [context], [outcome()]),
    /Lost write/,
  );
  await store.checkpoint(run, [context], [outcome()]);
  const saved = await store.run(String(run._id));
  assert.equal(saved.progress.completed, 1);
  assert.equal(saved.quotesRetrieved, 1);
  assert.equal(saved.batches.length, 1);
  assert.equal(saved.reason, undefined);
});

test("checkpoint persists timing measurements with progress", async () => {
  const run = await claimed();
  const timings = { providerCalls: 1, providerMs: 125 };
  await store.checkpoint(run, [context], [outcome()], timings);
  const saved = await store.run(String(run._id));
  assert.deepEqual(saved.timings, timings);
  assert.equal(saved.progress.completed, 1);
});

test("mixed outcomes persist batch context and failure reason, then finish partial", async () => {
  let run = await claimed();
  await store.saveOutcome(run, context, 0, outcome(), 1);
  await store.saveOutcome(run, context, 1, outcome(true), 3);
  run = await store.checkpoint(
    run,
    [context, context],
    await store.outcomes(run, [context, context], 0),
  );
  assert.equal(run.batches[0].status, "partial");
  assert.equal(run.batches[0].failures[0].reason, "HTTP 429");
  assert.equal(run.batches[0].failures[0].sourceCurrency, "GBP");
  await store.finish(run);
  const saved = await store.run(String(run._id));
  assert.equal(saved.status, "partial");
  assert.equal(saved.progress.pending, 0);
  assert.equal(saved.progress.failed, 1);
});

test("all failed outcomes finish failed; zero requests finish immediately", async () => {
  let run = await claimed();
  await store.saveOutcome(run, context, 0, outcome(true), 3);
  await store.saveOutcome(run, context, 1, outcome(true), 3);
  run = await store.checkpoint(
    run,
    [context, context],
    await store.outcomes(run, [context, context], 0),
  );
  await store.finish(run);
  assert.equal((await store.run(String(run._id))).status, "failed");
  const empty = await store.create("Wise", [], settings, "empty");
  assert.equal(empty.status, "success");
  assert.equal(empty.progress.total, 0);
});

test("new refreshes inherit the provider cooldown and reduced rate", async () => {
  const first = await claimed();
  await store.recordState(
    first,
    {},
    { rate: 2, cooldownUntil: 600000, nextLaunchAt: 5000 },
  );
  await store.release(first);
  const second = await store.create("Wise", ["GB"], settings, "next-refresh");
  const next = await store.claim(String(second._id), "Wise");
  assert.equal(next.throttle.rate, 2);
  assert.equal(next.throttle.cooldownUntil, 600000);
});

test("checkpoints count out-of-order results without waiting for the first request", async () => {
  const run = await claimed();
  const saved = await store.checkpoint(
    run,
    [context, context],
    [null, outcome()],
  );
  assert.equal(saved.progress.completed, 1);
  assert.equal(saved.progress.pending, 1);
  assert.equal(saved.quotesRetrieved, 1);
  assert.equal(saved.batches[0].status, "running");
});
