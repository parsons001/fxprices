import { test } from "node:test";
import assert from "node:assert/strict";

let rows = [];
let pipeline;
const db = {
  collection(name) {
    assert.equal(name, "quote_jobs");
    return {
      aggregate(value) {
        pipeline = value;
        return { toArray: async () => rows };
      },
    };
  },
};
globalThis.fxMongo = { connection: Promise.resolve({ db: () => db }) };
const { quoteJobStore } = await import("../lib/jobs/quote-job-store.js");

test("batch statuses group provider work by run and market", async (t) => {
  const previous = process.env.MONGODB_URI;
  process.env.MONGODB_URI = "mongodb://unused";
  t.after(() => {
    if (previous === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = previous;
  });
  rows = [
    {
      _id: {
        runId: "run-a",
        provider: "Wise",
        senderCountry: "GB",
        sourceCurrency: "GBP",
        currency: "EUR",
      },
      total: 5,
      queued: 1,
      running: 2,
      retrying: 0,
      succeeded: 2,
      failed: 0,
    },
    {
      _id: {
        runId: "run-a",
        provider: "Revolut",
        senderCountry: "GB",
        sourceCurrency: "GBP",
        currency: "EUR",
      },
      total: 3,
      queued: 0,
      running: 0,
      retrying: 0,
      succeeded: 1,
      failed: 2,
    },
    {
      _id: {
        runId: "run-b",
        provider: "Remitly",
        senderCountry: "US",
        sourceCurrency: "USD",
        currency: "CAD",
      },
      total: 2,
      queued: 0,
      running: 0,
      retrying: 0,
      succeeded: 0,
      failed: 2,
    },
  ];

  const batchesByRun = await quoteJobStore.batchStatuses(["run-a", "run-b"]);
  assert.deepEqual(batchesByRun.get("run-a"), [
    {
      runId: "run-a",
      provider: "Wise",
      senderCountry: "GB",
      sourceCurrency: "GBP",
      currency: "EUR",
      total: 5,
      queued: 1,
      running: 2,
      retrying: 0,
      succeeded: 2,
      failed: 0,
      completed: 2,
      status: "running",
    },
    {
      runId: "run-a",
      provider: "Revolut",
      senderCountry: "GB",
      sourceCurrency: "GBP",
      currency: "EUR",
      total: 3,
      queued: 0,
      running: 0,
      retrying: 0,
      succeeded: 1,
      failed: 2,
      completed: 3,
      status: "partial",
    },
  ]);
  assert.equal(batchesByRun.get("run-b")[0].status, "failed");
  assert.deepEqual(pipeline[0], {
    $match: { runId: { $in: ["run-a", "run-b"] } },
  });
  assert.deepEqual(pipeline[1].$group._id, {
    runId: "$runId",
    provider: "$provider",
    senderCountry: "$context.senderCountry",
    sourceCurrency: "$context.sourceCurrency",
    currency: "$context.currency",
  });
  assert.deepEqual(await quoteJobStore.batchStatuses([]), new Map());
});
