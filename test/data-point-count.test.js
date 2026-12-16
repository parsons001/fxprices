import { test } from "node:test";
import assert from "node:assert/strict";

// Simulate another server process updating the persisted counter.
let dataPoints = 100;
let latestPipeline;
let queuedDataPoints = 0;
const latestFilters = [];
let latestFindFilter;
let recentSnapshots = [];
const db = {
  collection(name) {
    return {
      find(filter) {
        latestFindFilter = filter;
        return {
          sort() {
            return this;
          },
          async toArray() {
            return recentSnapshots;
          },
        };
      },
      async findOne(filter, options) {
        if (name === "quote_metrics") return { dataPoints };
        latestFilters.push(filter);
        assert.deepEqual(options, { sort: { fetchedAt: -1, _id: -1 } });
        return null;
      },
      aggregate(pipeline) {
        if (name === "cron_runs")
          return { toArray: async () => [{ dataPoints: queuedDataPoints }] };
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

test("latest snapshot markets fall back to indexed point lookups", async (t) => {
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
  assert.equal(latestFilters.length, 4);
  assert.deepEqual(latestFilters[0], {
    senderCountry: "GB",
    sourceCurrency: "GBP",
    currency: "EUR",
    amount: 100,
    provider: "Wise",
  });
  assert.deepEqual(latestFindFilter.senderCountry, "GB");
  assert.deepEqual(latestFindFilter.sourceCurrency, "GBP");
  assert.deepEqual(latestFindFilter.currency, { $in: ["EUR", "USD"] });
  assert.deepEqual(latestFindFilter.amount, { $in: [100, 500] });
  assert.equal(latestPipeline, undefined);
});

test("latest snapshot lookup batches recent provider results without per-market queries", async (t) => {
  const previousUri = process.env.MONGODB_URI;
  process.env.MONGODB_URI = "mongodb://unused";
  t.after(() => {
    if (previousUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = previousUri;
    recentSnapshots = [];
  });
  const fetchedAt = new Date();
  recentSnapshots = ["Wise", "Revolut"].map((provider) => ({
    _id: provider,
    senderCountry: "GB",
    sourceCurrency: "GBP",
    currency: "EUR",
    amount: 100,
    provider,
    fetchedAt,
    quotes: [
      {
        provider,
        plan: provider === "Revolut" ? "STANDARD" : null,
        rate: 1.2,
        displayedFee: 0,
        sourceAmount: 100,
        targetAmount: provider === "Wise" ? 120 : 119,
        transferFee: null,
        exchangeFee: null,
      },
    ],
    quoteEstimates: [],
    errors: [],
  }));
  const store = createQuoteStore("indexed_recent_test");
  const [snapshot] = await store.latest({
    markets: [{ currency: "EUR", amount: 100 }],
  });
  assert.deepEqual(
    snapshot.quotes.map((quote) => quote.provider),
    ["Wise", "Revolut"],
  );
  assert.equal(snapshot.currency, "EUR");
  assert.equal(latestFilters.length, 4);
});

test("latest snapshot lookup uses exact GB/GBP match", async (t) => {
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
    senderCountry: "GB",
    sourceCurrency: "GBP",
  });
});

test("all-time count adds queue run totals to the baseline counter", async (t) => {
  const previous = process.env.MONGODB_URI;
  process.env.MONGODB_URI = "mongodb://unused";
  t.after(() => {
    if (previous === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = previous;
  });
  queuedDataPoints = 12;
  const store = createQuoteStore("queued_count_test");
  assert.equal(await store.allTimeDataPoints(), 137);
  assert.equal(dataPoints, 125);
});
