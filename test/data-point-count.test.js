import { test } from "node:test";
import assert from "node:assert/strict";

// Simulate another server process updating the persisted counter.
let dataPoints = 100;
let latestPipeline;
const latestFilters = [];
const db = {
  collection(name) {
    return {
      async findOne(filter, options) {
        if (name === "quote_metrics") return { dataPoints };
        latestFilters.push(filter);
        assert.deepEqual(options, { sort: { fetchedAt: -1, _id: -1 } });
        return null;
      },
      aggregate(pipeline) {
        latestPipeline = pipeline;
        return { toArray: async () => [] };
      },
    };
  },
};
globalThis.fxMongo = { connection: Promise.resolve({ db: () => db }) };
const { createQuoteStore } = await import("../lib/db/conversion-store.js");

test("all-time count reads updated database values after initialization", async (t) => {
  const previousUri = process.env.MONGODB_URI;
  process.env.MONGODB_URI = "mongodb://unused";
  t.after(() => {
    if (previousUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = previousUri;
  });
  const store = createQuoteStore("fresh_count_test");
  assert.equal(await store.allTimeDataPoints(), 100);
  dataPoints = 125;
  assert.equal(await store.allTimeDataPoints(), 125);
});

test("cached all-time count does not initialize by scanning snapshots", async (t) => {
  const previousUri = process.env.MONGODB_URI;
  process.env.MONGODB_URI = "mongodb://unused";
  t.after(() => {
    if (previousUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = previousUri;
  });
  const store = createQuoteStore("cached_count_test");
  assert.equal(await store.cachedAllTimeDataPoints(), 125);
});

test("latest snapshot markets use indexed point lookups", async (t) => {
  const previousUri = process.env.MONGODB_URI;
  process.env.MONGODB_URI = "mongodb://unused";
  t.after(() => {
    if (previousUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = previousUri;
  });
  const store = createQuoteStore("indexed_markets_test");
  assert.deepEqual(
    await store.latest({
      markets: [
        { currency: "EUR", amount: 100 },
        { currency: "USD", amount: 500 },
      ],
    }),
    [],
  );
  assert.equal(latestFilters.length, 6);
  assert.deepEqual(latestFilters[0], {
    $and: [
      {
        $or: [
          { senderCountry: "GB", sourceCurrency: "GBP" },
          { senderCountry: "GB", sourceCurrency: { $exists: false } },
          { senderCountry: { $exists: false }, sourceCurrency: "GBP" },
        ],
      },
      { currency: "EUR", amount: 100 },
      { provider: { $exists: false } },
    ],
  });
  assert.equal(latestPipeline, undefined);
});

test("latest snapshot lookup uses indexable GB/GBP match branches", async (t) => {
  const previousUri = process.env.MONGODB_URI;
  process.env.MONGODB_URI = "mongodb://unused";
  t.after(() => {
    if (previousUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = previousUri;
  });
  const store = createQuoteStore("indexed_latest_test");
  assert.deepEqual(await store.latest(), []);
  assert.deepEqual(latestPipeline[1].$sort, {
    sourceCurrency: 1,
    currency: 1,
    amount: 1,
    fetchedAt: -1,
    _id: -1,
  });
  assert.deepEqual(latestPipeline[0].$match, {
    $or: [
      { senderCountry: "GB", sourceCurrency: "GBP" },
      { senderCountry: "GB", sourceCurrency: { $exists: false } },
      { senderCountry: { $exists: false }, sourceCurrency: "GBP" },
    ],
  });
});
