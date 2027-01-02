import { snapshotDocument } from "../lib/quotes/quote-schema.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { updateConversion } from "../lib/quotes/update-conversion.js";
import { markupFor, formatPct, money, trueCost } from "../lib/utils/format.js";
import { getTestCurrencySettings } from "./currency-settings-fixture.js";

test("Conversion preserves fixed-budget calculations and partial provider failures", async (t) => {
  let wiseUnavailable = false;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.cache, "no-store");
    if (url.includes("wise.com")) {
      if (wiseUnavailable) return Response.json({}, { status: 503 });
      return Response.json([
        {
          payInMethod: "BALANCE",
          payOutMethod: "BALANCE",
          sourceCcy: "GBP",
          targetCcy: "EUR",
          midRate: 1.2,
          targetAmount: 60000,
          total: 1,
          sourceAmount: 50000,
        },
      ]);
    }
    return Response.json({
      rate: { rate: 1.2, weekend: true },
      recipient: { currency: "EUR", amount: 6000000 },
      plans: [
        {
          id: "STANDARD",
          name: "Standard",
          fees: {
            fx: { amount: 12300, currency: "GBP" },
            fxWeekend: {
              amount: {
                amount: { amount: 11200, currency: "GBP" },
                percentage: "1%",
              },
            },
            total: { currency: "GBP", amount: 23500 },
            cost: { currency: "GBP", amount: 5023500 },
          },
        },
      ],
    });
  });
  const settings = await getTestCurrencySettings();
  const context = {
    amount: 50000,
    currency: "EUR",
    senderCountry: "GB",
    sourceCurrency: "GBP",
    settings: { ...settings, amounts: [50000] },
  };
  const data = await updateConversion(context);
  const snapshot = snapshotDocument(data);
  const standard = data.quotes.find((quote) => quote.planId === "STANDARD");
  assert.equal(standard.sourceAmount, 50000);
  assert.equal(standard.receivedAmount, 59718);
  assert.equal(standard.feeGbp, 235);
  assert.equal(standard.fairUsageFeeGbp, 123);
  assert.equal(standard.weekendFeeGbp, 112);
  assert.equal(standard.weekend, true);
  assert.equal(standard.usedAllowanceGbp, null);
  assert.equal(
    formatPct(
      markupFor(
        snapshot.quotes.find((q) => q.plan === "STANDARD"),
        1.2,
      ),
    ),
    "+0.4700%",
  );
  assert.equal(trueCost(1, 50000), 500);
  assert.equal(trueCost(-1, 50000), -500);
  assert.equal(money(trueCost(1, 50000), "GBP"), "£500.00");
  assert.equal(money(trueCost(-1, 50000), "GBP"), "-£500.00");
  assert.equal(trueCost(null, 100), null);
  assert.equal(data.quotes.length, 6);
  assert.equal(
    markupFor(
      snapshot.quotes.find((q) => q.plan === "STANDARD"),
      1.2,
    ).toFixed(2),
    "0.47",
  );
  assert.ok(snapshot.fetchedAt instanceof Date);
  wiseUnavailable = true;
  const partial = await updateConversion(context);
  const partialSnapshot = snapshotDocument(partial);
  assert.equal(partial.quotes.length, 5);
  assert.equal(partialSnapshot.midMarketRate, null);
  assert.equal(
    markupFor(partialSnapshot.quotes[0], partialSnapshot.midMarketRate),
    null,
  );
  assert.equal(partial.errors[0].provider, "Wise");
  assert.deepEqual(
    partial.providerResults.map(({ provider, status, durationMs }) => ({
      provider,
      status,
      timed: Number.isFinite(durationMs) && durationMs >= 0,
    })),
    [
      { provider: "Wise", status: "failed", timed: true },
      { provider: "Revolut", status: "success", timed: true },
    ],
  );
  assert.equal(markupFor(standard, undefined), null);
});
