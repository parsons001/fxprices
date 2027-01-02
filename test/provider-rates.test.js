import { test } from "node:test";
import assert from "node:assert/strict";
import { providerRequests } from "../lib/jobs/quote-plan.js";

test("planning counts provider requests across modes and applies exclusions", () => {
  const settings = {
    amounts: [100, 200],
    convertCurrencyPairs: { GB: [{ sourceCurrency: "GBP", currency: "EUR" }] },
    internationalPaymentsCurrencyPairs: {
      GB: [
        { sourceCurrency: "GBP", currency: "EUR", destinationCountry: "ES" },
      ],
    },
    quoteExclusions: [
      { provider: "Wise", sourceCurrency: "GBP", currency: "EUR", amount: 100 },
    ],
  };
  assert.equal(providerRequests("Wise", ["GB"], settings).length, 2);
  assert.equal(providerRequests("Revolut", ["GB"], settings).length, 4);
  assert.equal(providerRequests("Remitly", ["GB"], settings).length, 2);
  assert.equal(providerRequests("Western Union", ["GB"], settings).length, 2);
  assert.equal(providerRequests("Mid-market", ["GB"], settings).length, 1);
  assert.ok(
    providerRequests("Remitly", ["GB"], settings).every(
      (context) => context.mode === "send",
    ),
  );
  assert.ok(
    providerRequests("Western Union", ["GB"], settings).every(
      (context) => context.mode === "send",
    ),
  );
});

test("mid-market pairs are deduplicated across modes, amounts and countries", () => {
  const settings = {
    amounts: [100, 500],
    convertCurrencyPairs: {
      GB: [{ sourceCurrency: "GBP", currency: "EUR" }],
      IE: [{ sourceCurrency: "GBP", currency: "EUR" }],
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
  assert.deepEqual(providerRequests("Mid-market", ["GB", "IE"], settings), [
    { mode: "mid-market" },
  ]);
});
