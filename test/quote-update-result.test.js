import { test } from "node:test";
import assert from "node:assert/strict";
import { summarizeQuoteUpdate } from "../lib/quotes/quote-update-result.js";
const context = {
  mode: "send",
  senderCountry: "GB",
  sourceCurrency: "GBP",
  currency: "EUR",
  amount: 1000,
};
const quotes = [
  { provider: "Wise" },
  { provider: "Revolut" },
  { provider: "Revolut" },
  { provider: "Remitly" },
];
test("update summary counts saved provider quotes without returning quote data", () => {
  assert.deepEqual(
    summarizeQuoteUpdate(context, { quotes, storage: { saved: true } }),
    {
      quotes: { Wise: 1, Revolut: 2, Remitly: 1 },
      failures: [],
    },
  );
});
test("partial provider failures retain the affected market and reason", () => {
  const result = summarizeQuoteUpdate(context, {
    quotes: quotes.slice(1),
    storage: { saved: true },
    errors: [{ provider: "Wise", message: "Quote unavailable (HTTP 503)" }],
  });
  assert.deepEqual(result.quotes, { Wise: 0, Revolut: 2, Remitly: 1 });
  const failure = result.failures[0];
  assert.equal(failure.provider, "Wise");
  assert.equal(failure.amount, 1000);
  assert.match(failure.message, /bank-transfer quotes for 1000 GBP → EUR/);
  assert.match(failure.message, /service was unavailable/);
  assert.match(failure.message, /3 quotes were saved/);
});
test("storage failures do not count unsaved quotes", () => {
  const result = summarizeQuoteUpdate(context, {
    quotes,
    storage: { saved: false, error: "Could not save to MongoDB" },
  });
  assert.deepEqual(result.quotes, { Wise: 0, Revolut: 0, Remitly: 0 });
  assert.equal(result.failures[0].stage, "storage");
  assert.match(result.failures[0].message, /Could not save to MongoDB/);
  assert.match(result.failures[0].message, /0 quotes were saved/);
});
test("unexpected failures retain context and bound error size", () => {
  const result = summarizeQuoteUpdate(context, { error: "x".repeat(2000) });
  assert.equal(result.failures[0].stage, "update");
  assert.equal(result.failures[0].senderCountry, "GB");
  assert.ok(result.failures[0].message.length <= 1000);
  assert.match(result.failures[0].message, /storage could not be confirmed/);
});
