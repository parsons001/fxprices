import { test } from "node:test";
import assert from "node:assert/strict";
import { serializeProviderQuotes } from "../lib/quotes/quote-schema.js";
import { conversionDocument } from "../lib/db/conversion-store.js";

test("Stored quotes contain only the requested fields and preserve estimate status", () => {
  const result = {
    sourceCurrency: "GBP",
    currency: "EUR",
    amount: 100,
    fetchedAt: "2026-12-16T00:00:00Z",
    quotes: [
      {
        provider: "Revolut",
        planId: "PLUS",
        option: "Plus",
        estimated: true,
        rate: 1.2,
        feeGbp: 1,
        sourceAmount: 100,
        receivedAmount: 118.8,
        transferFeeGbp: 0.4,
        variableFeeGbp: 0.6,
        markupPct: -1,
      },
    ],
    errors: [],
  };
  const document = conversionDocument(result);
  assert.deepEqual(document.quotes, [
    {
      provider: "Revolut",
      plan: "PLUS",
      rate: 1.2,
      displayedFee: 1,
      sourceAmount: 100,
      targetAmount: 118.8,
      transferFee: 0.4,
      exchangeFee: 0.6,
    },
  ]);
  assert.deepEqual(document.quoteEstimates, [
    { provider: "Revolut", plan: "PLUS", estimated: true },
  ]);
  assert.deepEqual(serializeProviderQuotes(result.quotes), {
    quotes: document.quotes,
    quoteEstimates: document.quoteEstimates,
  });
});

test("Provider serialization preserves zero and missing fees", () => {
  const { quotes } = serializeProviderQuotes([
    { provider: "Revolut", feeGbp: 0, transferFeeGbp: 0, variableFeeGbp: 0 },
    { provider: "Revolut", feeGbp: 1 },
    { provider: "Remitly", feeGbp: 2 },
  ]);
  assert.equal(quotes[0].transferFee, 0);
  assert.equal(quotes[0].exchangeFee, 0);
  assert.equal(quotes[1].transferFee, null);
  assert.equal(quotes[1].exchangeFee, null);
  assert.equal(quotes[2].transferFee, 2);
});
