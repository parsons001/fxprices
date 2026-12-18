import { test } from "node:test";
import assert from "node:assert/strict";

// Simulate another server process updating the persisted counter.
let dataPoints = 100;
let metricExists = true;
let initializationScans = 0;
let latestPipeline;
let queuedDataPoints = 0;
const latestFilters = [];
let latestFindFilter;
let recentSnapshots = [];
let fallbackSnapshots = new Map();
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
        if (name === "quote_metrics")
          return metricExists ? { dataPoints } : null;
        latestFilters.push(filter);
        assert.deepEqual(options, { sort: { fetchedAt: -1, _id: -1 } });
        return fallbackSnapshots.get(JSON.stringify(filter)) ?? null;
      },
      aggregate(pipeline) {
        if (name === "cron_runs")
          return { toArray: async () => [{ dataPoints: queuedDataPoints }] };
        initializationScans++;
        latestPipeline = pipeline;
        return { toArray: async () => [] };
      },
      async updateOne(filter, update) {
        assert.equal(name, "quote_metrics");
        dataPoints = update.$setOnInsert.dataPoints;
        metricExists = true;
      },
    };
  },
};
globalThis.fxMongo = { connection: Promise.resolve({ db: () => db }) };
const { createQuoteStore } = await import("../lib/db/quote-store.js");
const { initializeQuoteDataPoints, readQuoteDataPoints } =
  await import("../lib/db/quote-metrics.js");

test("all-time count reads updated database values after initialization", async (t) => {
  const previousUri = process.env.MONGODB_URI;
  process.env.MONGODB_URI = "mongodb://unused";
  t.after(() => {
    if (previousUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = previousUri;
  });
  await initializeQuoteDataPoints("fresh_count_test");
  assert.equal(await readQuoteDataPoints("fresh_count_test"), 100);
  dataPoints = 125;
  assert.equal(await readQuoteDataPoints("fresh_count_test"), 125);
});

test("reading all-time count does not initialize by scanning snapshots", async (t) => {
  const previousUri = process.env.MONGODB_URI;
  process.env.MONGODB_URI = "mongodb://unused";
  t.after(() => {
    if (previousUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = previousUri;
  });
  assert.equal(await readQuoteDataPoints("cached_count_test"), 125);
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

test("latest snapshot lookup keeps recent quotes and older missing providers", async (t) => {
  const previousUri = process.env.MONGODB_URI;
  process.env.MONGODB_URI = "mongodb://unused";
  t.after(() => {
    if (previousUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = previousUri;
    recentSnapshots = [];
    fallbackSnapshots = new Map();
  });
  const snapshot = (provider, fetchedAt, id) => ({
    _id: id,
    senderCountry: "GB",
    sourceCurrency: "GBP",
    currency: "EUR",
    amount: 100,
    provider,
    fetchedAt: new Date(fetchedAt),
    quotes: [{ provider, plan: null, rate: 1.2 }],
    quoteEstimates: [],
    errors: [],
  });
  recentSnapshots = [
    snapshot("Wise", "2026-01-02T00:00:00Z", "new"),
    snapshot("Wise", "2026-01-01T23:00:00Z", "old"),
  ];
  fallbackSnapshots.set(
    JSON.stringify({
      senderCountry: "GB",
      sourceCurrency: "GBP",
      currency: "EUR",
      amount: 100,
      provider: "Revolut",
    }),
    snapshot("Revolut", "2025-12-01T00:00:00Z", "fallback"),
  );
  const [result] = await createQuoteStore("fallback_test").latest({
    markets: [{ currency: "EUR", amount: 100 }],
  });
  assert.deepEqual(result.providerFetchedAt, {
    Wise: "2026-01-02T00:00:00.000Z",
    Revolut: "2025-12-01T00:00:00.000Z",
  });
  assert.deepEqual(
    result.quotes.map((quote) => quote.provider),
    ["Wise", "Revolut"],
  );
});

test("latest snapshot lookup requires an explicit market list", async (t) => {
  const previousUri = process.env.MONGODB_URI;
  process.env.MONGODB_URI = "mongodb://unused";
  t.after(() => {
    if (previousUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = previousUri;
  });
  const store = createQuoteStore("indexed_latest_test");
  await assert.rejects(store.latest(), /Markets are required/);
  assert.deepEqual(await store.latest({ markets: [] }), []);
});

test("all-time count adds queue run totals to the baseline counter", async (t) => {
  const previous = process.env.MONGODB_URI;
  process.env.MONGODB_URI = "mongodb://unused";
  t.after(() => {
    if (previous === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = previous;
  });
  queuedDataPoints = 12;
  await initializeQuoteDataPoints("queued_count_test");
  assert.equal(await readQuoteDataPoints("queued_count_test"), 137);
  assert.equal(dataPoints, 125);
});

test("all-time count reinitializes if the persisted counter is removed", async (t) => {
  const previous = process.env.MONGODB_URI;
  process.env.MONGODB_URI = "mongodb://unused";
  t.after(() => {
    if (previous === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = previous;
    metricExists = true;
    dataPoints = 125;
    queuedDataPoints = 0;
  });
  await initializeQuoteDataPoints("removed_count_test");
  assert.equal(await readQuoteDataPoints("removed_count_test"), 137);
  metricExists = false;
  await initializeQuoteDataPoints("removed_count_test");
  assert.equal(await readQuoteDataPoints("removed_count_test"), 12);
});

test("concurrent count initialization shares a single scan", async (t) => {
  const previous = process.env.MONGODB_URI;
  process.env.MONGODB_URI = "mongodb://unused";
  metricExists = false;
  initializationScans = 0;
  t.after(() => {
    if (previous === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = previous;
    metricExists = true;
    dataPoints = 125;
  });
  await Promise.all([
    initializeQuoteDataPoints("concurrent_count_test"),
    initializeQuoteDataPoints("concurrent_count_test"),
  ]);
  assert.equal(await readQuoteDataPoints("concurrent_count_test"), 0);
  assert.equal(initializationScans, 1);
});
