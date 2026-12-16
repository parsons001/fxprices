import { test } from "node:test";
import assert from "node:assert/strict";
import {
  configuredCurrencyPairCount,
  savedQuoteCountForRun,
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

test("Dashboard counts saved quotes from every provider in the latest run", () => {
  assert.equal(
    savedQuoteCountForRun({
      totals: { quotes: { Wise: 5, Revolut: 3, Remitly: 2 } },
    }),
    10,
  );
  assert.equal(savedQuoteCountForRun(null), 0);
});
