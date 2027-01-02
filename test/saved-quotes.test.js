import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeSnapshots,
  preparePair,
  sortQuotesForDisplay,
} from "../lib/quotes/snapshot.js";
import { formatPct, money } from "../lib/utils/format.js";
import { conversionStore } from "../lib/db/quote-store.js";
import { createSavedQuotesHandler } from "../lib/api/saved-quotes-handler.js";
import { getTestCurrencySettings } from "./currency-settings-fixture.js";

const signedIn = async () => ({ user: { id: "user" } });
const GET = createSavedQuotesHandler(
  conversionStore,
  getTestCurrencySettings,
  undefined,
  signedIn,
);

test("saved quote API requires a session before loading settings or data", async () => {
  const handler = createSavedQuotesHandler(
    conversionStore,
    () => {
      throw new Error("Settings must not be loaded");
    },
    "convert",
    async () => null,
  );
  const response = await handler(new Request("http://localhost/api/convert"));
  assert.equal(response.status, 401);
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("Saved quote API returns service unavailable when settings fail", async () => {
  const handler = createSavedQuotesHandler(
    conversionStore,
    async () => {
      throw new Error("Private quote settings detail");
    },
    "convert",
    signedIn,
  );
  const response = await handler(new Request("http://localhost/api/convert"));
  assert.equal(response.status, 503);
  assert.equal(
    (await response.json()).error,
    "Quote configuration is unavailable.",
  );
});

test("Saved quote route only reads saved snapshots and filters them", async (t) => {
  let latestOptions;
  t.mock.method(globalThis, "fetch", () => {
    throw new Error("Must not fetch new quotes");
  });
  t.mock.method(conversionStore, "latest", async (options) => {
    latestOptions = options;
    return [
      { currency: "EUR", amount: 100 },
      { currency: "USD", amount: 100 },
      { currency: "EUR", amount: 500 },
    ];
  });
  const response = await GET(
    new Request("http://localhost/api/convert?currency=EUR&amount=100"),
  );
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).snapshots, [
    { currency: "EUR", amount: 100 },
  ]);
  assert.deepEqual(latestOptions.markets, [{ currency: "EUR", amount: 100 }]);
  assert.equal(response.headers.get("cache-control"), "no-store");
  t.mock.method(conversionStore, "latest", async () => {
    throw new Error("Private details");
  });
  const failed = await GET(new Request("http://localhost/api/convert"));
  assert.equal(failed.status, 503);
  assert.ok(!(await failed.text()).includes("Private details"));
});

test("Saved quote API can return the selected range of history", async (t) => {
  let historyOptions;
  t.mock.method(conversionStore, "history", async (options) => {
    historyOptions = options;
    return [{ currency: "EUR", amount: 500 }];
  });
  const response = await GET(
    new Request(
      "http://localhost/api/convert?currency=EUR&amount=500&days=7&senderCountry=GB&sourceCurrency=GBP",
    ),
  );
  assert.equal(response.status, 200);
  assert.deepEqual(historyOptions, {
    senderCountry: "GB",
    sourceCurrency: "GBP",
    days: 7,
    currency: "EUR",
    amount: 500,
  });
  assert.deepEqual((await response.json()).snapshots, [
    { currency: "EUR", amount: 500 },
  ]);
});

test("Saved quote API rejects unsupported history ranges", async () => {
  const response = await GET(
    new Request("http://localhost/api/convert?currency=EUR&days=2"),
  );
  assert.equal(response.status, 400);
});

test("Send saved quote API accepts configured send-only currency pairs", async (t) => {
  let latestOptions;
  t.mock.method(conversionStore, "latest", async (options) => {
    latestOptions = options;
    return [];
  });
  const settingsProvider = async () => ({
    ...(await getTestCurrencySettings()),
    internationalPaymentsCurrencyPairs: {
      GB: [
        { sourceCurrency: "GBP", currency: "EUR" },
        { sourceCurrency: "GBP", currency: "NGN" },
      ],
      IE: [],
    },
  });
  const sendHandler = createSavedQuotesHandler(
    conversionStore,
    settingsProvider,
    "send",
    signedIn,
  );
  const response = await sendHandler(
    new Request(
      "http://localhost/api/send?currency=NGN&amount=100&sourceCurrency=GBP",
    ),
  );
  assert.equal(response.status, 200);
  assert.deepEqual(latestOptions.markets, [{ currency: "NGN", amount: 100 }]);
});

test("Saved snapshots are normalized for incomplete data", () => {
  const normalized = normalizeSnapshots([
    {
      currency: "EUR",
      amount: 100,
      fetchedAt: "2024-01-02T03:04:05.000Z",
    },
  ]);
  assert.deepEqual(normalized[0].quotes, []);
  assert.deepEqual(normalized[0].errors, []);
  assert.deepEqual(normalized[0].storage, {});
});

test("prepared quotes use signed received-amount markup for all providers", () => {
  const pair = {
    amount: 100,
    midMarketRate: 1.2,
    fetchedAt: "2027-01-01T10:00:00.000Z",
    providerFetchedAt: { Visa: "2027-01-01T10:01:00.000Z" },
    quotes: [
      { provider: "Revolut", sourceAmount: 100, targetAmount: 118 },
      { provider: "Remitly", sourceAmount: 100, targetAmount: 122 },
      { provider: "Visa", sourceAmount: 100, targetAmount: 118, rate: 1.3 },
    ],
  };
  const { rows } = preparePair(pair, ["Revolut", "Remitly", "Visa"]);
  const byProvider = Object.fromEntries(rows.map((row) => [row.provider, row]));
  assert.ok(Math.abs(byProvider.Revolut.markup - 1.6666666667) < 1e-8);
  assert.ok(Math.abs(byProvider.Remitly.markup - -1.6666666667) < 1e-8);
  assert.ok(Math.abs(byProvider.Visa.markup - 1.6666666667) < 1e-8);
  assert.equal(byProvider.Visa.fetchedAt, pair.providerFetchedAt.Visa);
  assert.equal(byProvider.Revolut.fetchedAt, pair.fetchedAt);
  const missingBenchmark = preparePair({ ...pair, midMarketRate: null }, [
    "Visa",
  ]);
  assert.equal(missingBenchmark.rows[0].markup, null);
});

test("Convert and Send quotes use the same provider and plan order", () => {
  const convertQuotes = [
    { provider: "Revolut", plan: "ULTRA" },
    { provider: "Wise" },
    { provider: "Revolut", plan: "PLUS" },
    { provider: "Revolut", plan: "STANDARD" },
  ];
  const sendQuotes = [
    { provider: "Revolut", plan: "STANDARD" },
    { provider: "Revolut", plan: "PLUS" },
    { provider: "Wise" },
    { provider: "Revolut", plan: "ULTRA" },
  ];
  const order = (quotes) =>
    sortQuotesForDisplay(quotes).map(
      (quote) => `${quote.provider}:${quote.plan ?? ""}`,
    );
  assert.deepEqual(order(convertQuotes), order(sendQuotes));
  assert.deepEqual(order(convertQuotes), [
    "Wise:",
    "Revolut:STANDARD",
    "Revolut:PLUS",
    "Revolut:ULTRA",
  ]);
});

test("Currency formatting stays stable across runtimes", () => {
  assert.equal(money(36913.62, "PKR"), "PKR 36,913.62");
  assert.equal(money(10000, "JPY"), "JP¥10,000");
});

test("markup formatting displays the sign", () => {
  assert.equal(formatPct(-1.25), "-1.2500%");
  assert.equal(formatPct(1.25), "+1.2500%");
  assert.equal(formatPct(0), "+0.0000%");
  assert.equal(formatPct(-1.25, 2), "-1.25%");
  assert.equal(formatPct(null), "—");
});
