import { test } from "node:test";
import assert from "node:assert/strict";
import {
  configuredCurrencyPairCount,
  savedQuoteCountForRuns,
} from "../lib/quotes/dashboard-metrics.js";

test("Dashboard counts unique configured pairs across modes and countries", () => {
  assert.equal(
    configuredCurrencyPairCount({
      convertCurrencyPairs: {
        GB: [
          { sourceCurrency: "GBP", currency: "EUR" },
          { sourceCurrency: "EUR", currency: "GBP" },
        ],
        US: [{ sourceCurrency: "USD", currency: "EUR" }],
      },
      internationalPaymentsCurrencyPairs: {
        GB: [
          { sourceCurrency: "GBP", currency: "EUR", destinationCountry: "FR" },
          { sourceCurrency: "GBP", currency: "NGN", destinationCountry: "NG" },
        ],
        US: [
          { sourceCurrency: "GBP", currency: "EUR", destinationCountry: "FR" },
        ],
      },
    }),
    4,
  );
  assert.equal(
    configuredCurrencyPairCount({
      convertCurrencyPairs: {},
      internationalPaymentsCurrencyPairs: {},
    }),
    0,
  );
});

test("Dashboard totals saved quotes across the latest provider runs", () => {
  assert.equal(
    savedQuoteCountForRuns([
      { quotesRetrieved: 10 },
      { quotesRetrieved: 5 },
      { quotesRetrieved: 0 },
      {},
    ]),
    15,
  );
  assert.equal(savedQuoteCountForRuns([]), 0);
});
