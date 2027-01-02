import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchMidMarketRates } from "../lib/jobs/providers/wise-mid-market/index.js";

const settings = {
  convertCurrencyPairs: {
    GB: [{ sourceCurrency: "GBP", currency: "EUR" }],
    IE: [{ sourceCurrency: "EUR", currency: "GBP" }],
  },
  internationalPaymentsCurrencyPairs: {
    GB: [
      { sourceCurrency: "GBP", currency: "EUR", destinationCountry: "ES" },
      { sourceCurrency: "GBP", currency: "USD", destinationCountry: "US" },
    ],
    IE: [],
  },
  cardCurrencyPairs: {
    GB: [{ sourceCurrency: "USD", currency: "GBP" }],
    IE: [{ sourceCurrency: "GBP", currency: "EUR" }],
  },
};

function setToken(t, value) {
  const previous = process.env.WISE_API_TOKEN;
  if (value === undefined) delete process.env.WISE_API_TOKEN;
  else process.env.WISE_API_TOKEN = value;
  t.after(() => {
    if (previous === undefined) delete process.env.WISE_API_TOKEN;
    else process.env.WISE_API_TOKEN = previous;
  });
}

test("fetches all Wise rates once and returns configured pairs only", async (t) => {
  setToken(t, "test-token");
  let requests = 0;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests++;
    assert.equal(url, "https://api.wise.com/2026Q4/rates");
    assert.equal(options.headers.Authorization, "Bearer test-token");
    return Response.json([
      {
        source: "GBP",
        target: "EUR",
        rate: 1.2,
        time: "2027-01-02T02:00:00+0000",
      },
      {
        source: "EUR",
        target: "GBP",
        rate: 0.83,
        time: "2027-01-02T02:00:00+0000",
      },
      {
        source: "GBP",
        target: "USD",
        rate: 1.25,
        time: "2027-01-02T02:00:00+0000",
      },
      {
        source: "USD",
        target: "GBP",
        rate: 0.8,
        time: "2027-01-02T02:00:00+0000",
      },
      {
        source: "GBP",
        target: "CAD",
        rate: 1.7,
        time: "2027-01-02T02:00:00+0000",
      },
    ]);
  });

  const { rates, missingPairs } = await fetchMidMarketRates(
    ["GB", "IE"],
    settings,
  );
  assert.equal(requests, 1);
  assert.deepEqual(
    rates.map(({ sourceCurrency, currency, rate }) => [
      sourceCurrency,
      currency,
      rate,
    ]),
    [
      ["GBP", "EUR", 1.2],
      ["EUR", "GBP", 0.83],
      ["GBP", "USD", 1.25],
      ["USD", "GBP", 0.8],
    ],
  );
  assert.ok(rates.every(({ rateAt }) => rateAt instanceof Date));
  assert.deepEqual(missingPairs, []);
});

test("returns available rates and reports configured pairs Wise omits", async (t) => {
  setToken(t, "test-token");
  t.mock.method(globalThis, "fetch", async () =>
    Response.json([
      {
        source: "GBP",
        target: "EUR",
        rate: 1.2,
        time: "2027-01-02T02:00:00+0000",
      },
      {
        source: "USD",
        target: "GBP",
        rate: 0.8,
        time: "2027-01-02T02:00:00+0000",
      },
    ]),
  );
  const result = await fetchMidMarketRates(["GB"], settings);
  assert.deepEqual(
    result.rates.map(({ sourceCurrency, currency }) => [
      sourceCurrency,
      currency,
    ]),
    [
      ["GBP", "EUR"],
      ["USD", "GBP"],
    ],
  );
  assert.deepEqual(
    result.missingPairs.map(({ sourceCurrency, currency }) => [
      sourceCurrency,
      currency,
    ]),
    [["GBP", "USD"]],
  );
});

test("requires a Wise token without making a request", async (t) => {
  setToken(t, undefined);
  t.mock.method(globalThis, "fetch", () =>
    assert.fail("Must not call Wise without a token"),
  );
  await assert.rejects(
    fetchMidMarketRates(["GB"], settings),
    /WISE_API_TOKEN is not configured/,
  );
});

test("uses a 1:1 rate for same-currency pairs from one Wise request", async (t) => {
  setToken(t, "test-token");
  let requests = 0;
  t.mock.method(globalThis, "fetch", async () => {
    requests++;
    return Response.json([]);
  });
  const { rates, missingPairs } = await fetchMidMarketRates(["GB"], {
    convertCurrencyPairs: {
      GB: [{ sourceCurrency: "GBP", currency: "GBP" }],
    },
    internationalPaymentsCurrencyPairs: { GB: [] },
    cardCurrencyPairs: { GB: [] },
  });
  assert.equal(rates.length, 1);
  assert.deepEqual(
    rates.map(({ sourceCurrency, currency, rate }) => [
      sourceCurrency,
      currency,
      rate,
    ]),
    [["GBP", "GBP", 1]],
  );
  assert.ok(rates[0].rateAt instanceof Date);
  assert.equal(requests, 1);
  assert.deepEqual(missingPairs, []);
});
