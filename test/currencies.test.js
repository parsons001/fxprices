import { test } from "node:test";
import assert from "node:assert/strict";
import {
  defaultQuoteAmount,
  getCurrencySettings,
  normalizeStoredCurrencySettings,
  parseCurrencySettings,
} from "../lib/config/currencies.js";

const paymentPairs = (pairs) =>
  pairs.map(([sourceCurrency, currency, destinationCountry]) => ({
    sourceCurrency,
    currency,
    destinationCountry,
  }));

test("Default quote amount uses 1000 when configured, otherwise the first configured amount", () => {
  assert.equal(defaultQuoteAmount([250, 1000, 500]), 1000);
  assert.equal(defaultQuoteAmount([250, 500]), 250);
});

test("Currency settings normalize currencies and preserve amount values", () => {
  const settings = parseCurrencySettings({
    convertCurrencyPairs: {
      GB: ["GBP:usd", "GBP:EUR", "GBP:USD"],
      IE: ["EUR:GBP", "GBP:USD"],
    },
    internationalPaymentsCurrencyPairs: {
      GB: paymentPairs([
        ["GBP", "USD", "US"],
        ["GBP", "EUR", "ES"],
      ]),
      IE: paymentPairs([
        ["EUR", "GBP", "GB"],
        ["GBP", "USD", "US"],
      ]),
    },
    amounts: [250, 1000, 250],
  });
  assert.deepEqual(settings.amounts, [250, 1000]);
  assert.ok(
    settings.convertCurrencyPairs.GB.some(
      ({ sourceCurrency, currency }) =>
        sourceCurrency === "GBP" && currency === "USD",
    ),
  );
  assert.ok(
    settings.convertCurrencyPairs.IE.some(
      ({ sourceCurrency, currency }) =>
        sourceCurrency === "EUR" && currency === "GBP",
    ),
  );
  assert.deepEqual(settings.convertCurrencyPairs.GB, [
    { sourceCurrency: "GBP", currency: "USD" },
    { sourceCurrency: "GBP", currency: "EUR" },
  ]);
});

test("Currency settings keep payment pairs independent from Convert", () => {
  const settings = parseCurrencySettings({
    convertCurrencyPairs: {
      GB: ["GBP:EUR"],
      IE: ["EUR:GBP"],
    },
    internationalPaymentsCurrencyPairs: {
      GB: paymentPairs([
        ["GBP", "NGN", "NG"],
        ["EUR", "NGN", "NG"],
      ]),
      IE: paymentPairs([["EUR", "NGN", "NG"]]),
    },
    amounts: [100],
  });
  assert.deepEqual(settings.convertCurrencyPairs.GB, [
    { sourceCurrency: "GBP", currency: "EUR" },
  ]);
  assert.deepEqual(settings.internationalPaymentsCurrencyPairs.GB, [
    { sourceCurrency: "GBP", currency: "NGN", destinationCountry: "NG" },
    { sourceCurrency: "EUR", currency: "NGN", destinationCountry: "NG" },
  ]);
});

test("Stored legacy settings migrate into independent Convert and payments lists", () => {
  const settings = normalizeStoredCurrencySettings({
    currencyPairs: {
      GB: [{ sourceCurrency: "GBP", currency: "EUR" }],
      IE: [{ sourceCurrency: "EUR", currency: "GBP" }],
    },
    sendCurrencyPairs: {
      GB: [{ sourceCurrency: "GBP", currency: "NGN" }],
      IE: [],
    },
    amounts: [100],
    quoteExclusions: [],
  });
  assert.deepEqual(settings.convertCurrencyPairs.GB, [
    { sourceCurrency: "GBP", currency: "EUR" },
  ]);
  assert.deepEqual(settings.internationalPaymentsCurrencyPairs.GB, [
    {
      sourceCurrency: "GBP",
      currency: "EUR",
      destinationCountry: "ES",
    },
    { sourceCurrency: "GBP", currency: "NGN", destinationCountry: "NG" },
  ]);
});

test("Existing database payment pairs are backfilled and persisted with destination countries", async () => {
  const storedSettings = {
    convertCurrencyPairs: { GB: [], IE: [] },
    internationalPaymentsCurrencyPairs: {
      GB: [{ sourceCurrency: "GBP", currency: "NGN" }],
      IE: [{ sourceCurrency: "EUR", currency: "GBP" }],
    },
    amounts: [100],
    quoteExclusions: [],
  };
  let update;
  const settings = await getCurrencySettings(async () => ({
    collection: () => ({
      findOne: async () => ({ settings: storedSettings }),
      updateOne: async (filter, change) => {
        update = { filter, change };
      },
    }),
  }));
  assert.equal(
    settings.internationalPaymentsCurrencyPairs.GB[0].destinationCountry,
    "NG",
  );
  assert.equal(
    update.change.$set.settings.internationalPaymentsCurrencyPairs.IE[0]
      .destinationCountry,
    "GB",
  );
});

test("Currency settings reject malformed currencies and amounts", () => {
  assert.throws(
    () =>
      parseCurrencySettings({
        convertCurrencyPairs: { GB: ["GBP:US"], IE: ["EUR:EUR"] },
        internationalPaymentsCurrencyPairs: {
          GB: paymentPairs([["GBP", "EUR", "ES"]]),
          IE: paymentPairs([["EUR", "GBP", "GB"]]),
        },
        amounts: [100],
      }),
    /SOURCE:TARGET/,
  );
  assert.throws(
    () =>
      parseCurrencySettings({
        convertCurrencyPairs: { GB: ["GBP:EUR"], IE: ["EUR:EUR"] },
        internationalPaymentsCurrencyPairs: {
          GB: paymentPairs([["GBP", "EUR", "ES"]]),
          IE: paymentPairs([["EUR", "GBP", "GB"]]),
        },
        amounts: [100, 0],
      }),
    /positive finite numbers/,
  );
});

test("Currency settings require country maps and a numeric amount array", () => {
  assert.throws(
    () =>
      parseCurrencySettings({
        convertCurrencyPairs: "GBP:EUR",
        internationalPaymentsCurrencyPairs: {
          GB: paymentPairs([["GBP", "EUR", "ES"]]),
          IE: paymentPairs([["EUR", "GBP", "GB"]]),
        },
        amounts: [100],
      }),
    /convertCurrencyPairs.*object/,
  );
  assert.throws(
    () =>
      parseCurrencySettings({
        convertCurrencyPairs: { GB: ["GBP:EUR"], IE: ["EUR:EUR"] },
        internationalPaymentsCurrencyPairs: {
          GB: paymentPairs([["GBP", "EUR", "ES"]]),
          IE: paymentPairs([["EUR", "GBP", "GB"]]),
        },
        amounts: "100,500",
      }),
    /amounts.*array/,
  );
  assert.throws(
    () =>
      parseCurrencySettings({
        convertCurrencyPairs: { GB: ["GBP:EUR"], IE: ["EUR:EUR"] },
        internationalPaymentsCurrencyPairs: {
          GB: paymentPairs([["GBP", "EUR", "ES"]]),
          IE: paymentPairs([["EUR", "GBP", "GB"]]),
        },
        amounts: ["100"],
      }),
    /only positive finite numbers/,
  );
});

test("Currency settings require a pair list for every supported country", () => {
  assert.throws(
    () =>
      parseCurrencySettings({
        convertCurrencyPairs: { GB: ["GBP:EUR"] },
        internationalPaymentsCurrencyPairs: {
          GB: paymentPairs([["GBP", "EUR", "ES"]]),
          IE: paymentPairs([["EUR", "GBP", "GB"]]),
        },
        amounts: [100],
      }),
    /convertCurrencyPairs\.IE/,
  );
});

test("International payment pairs require a valid destination country code", () => {
  assert.throws(
    () =>
      parseCurrencySettings({
        convertCurrencyPairs: { GB: ["GBP:XOT"], IE: ["EUR:GBP"] },
        internationalPaymentsCurrencyPairs: {
          GB: [{ sourceCurrency: "GBP", currency: "XOT" }],
          IE: paymentPairs([["EUR", "GBP", "GB"]]),
        },
        amounts: [100],
      }),
    /valid ISO-2 destinationCountry code/,
  );
  const settings = parseCurrencySettings({
    convertCurrencyPairs: { GB: ["GBP:XOT"], IE: ["EUR:GBP"] },
    internationalPaymentsCurrencyPairs: {
      GB: paymentPairs([["GBP", "XOT", "NG"]]),
      IE: paymentPairs([["EUR", "GBP", "GB"]]),
    },
    amounts: [100],
  });
  assert.deepEqual(settings.internationalPaymentsCurrencyPairs.GB, [
    { sourceCurrency: "GBP", currency: "XOT", destinationCountry: "NG" },
  ]);
  assert.throws(
    () =>
      parseCurrencySettings({
        convertCurrencyPairs: { GB: ["GBP:XOT"], IE: ["EUR:GBP"] },
        internationalPaymentsCurrencyPairs: {
          GB: paymentPairs([
            ["GBP", "XOT", "NG"],
            ["GBP", "XOT", "US"],
          ]),
          IE: paymentPairs([["EUR", "GBP", "GB"]]),
        },
        amounts: [100],
      }),
    /cannot have multiple destination countries/,
  );
});

test("Currency settings require both pair maps and amounts", () => {
  assert.throws(
    () => parseCurrencySettings(),
    /convertCurrencyPairs.*required/,
  );
  assert.throws(
    () =>
      parseCurrencySettings({
        convertCurrencyPairs: { GB: ["GBP:EUR"], IE: ["EUR:EUR"] },
        internationalPaymentsCurrencyPairs: {
          GB: paymentPairs([["GBP", "EUR", "ES"]]),
          IE: paymentPairs([["EUR", "GBP", "GB"]]),
        },
      }),
    /amounts.*required/,
  );
});

test("Missing database settings are reported without an external config fallback", async () => {
  let updates = 0;
  await assert.rejects(
    getCurrencySettings(async () => ({
      collection: () => ({
        findOne: async () => null,
        updateOne: async () => {
          updates += 1;
        },
      }),
    })),
    /Quote settings are missing from the application database/,
  );
  assert.equal(updates, 0);
});
