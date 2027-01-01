import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SELECTED_PROVIDERS,
  isQuoteProviderSelected,
  quoteFilterOptions,
  resolveQuoteFilters,
  resolveQuoteDate,
  resolveSelectedProviders,
} from "../lib/quotes/quote-filters.js";
import { parseCurrencyPairs } from "../lib/config/currency-pairs.js";
import { mergeSelectedProviders } from "../lib/quotes/provider-filters.js";

test("shared provider preferences retain selections from other pages", () => {
  const saved = ["Wise", "Remitly", "Visa", "Mastercard"];
  assert.deepEqual(mergeSelectedProviders(["Visa"], saved, "spend"), [
    "Visa",
    "Wise",
    "Remitly",
  ]);
  assert.deepEqual(mergeSelectedProviders(["Wise"], saved, "send"), [
    "Wise",
    "Visa",
    "Mastercard",
  ]);
  assert.deepEqual(mergeSelectedProviders(["Revolut:PLUS"], saved, "convert"), [
    "Revolut:PLUS",
    "Remitly",
    "Visa",
    "Mastercard",
  ]);
});

test("shared page filters preserve country defaults and reject invalid selections", () => {
  const settings = {
    amounts: [100, 500, 1000, 5000, 10000],
    convertCurrencyPairs: {
      GB: parseCurrencyPairs([
        "GBP:AED",
        "GBP:EUR",
        "GBP:USD",
        "EUR:GBP",
        "EUR:AED",
        "EUR:USD",
      ]),
      IE: parseCurrencyPairs(["EUR:GBP", "EUR:AED", "EUR:USD"]),
    },
  };
  const uk = resolveQuoteFilters({}, settings);
  assert.equal(uk.selectedCurrency, "EUR");
  assert.equal(uk.sourceCurrency, "GBP");
  assert.deepEqual(uk.selectedProviders, DEFAULT_SELECTED_PROVIDERS);
  const sendSettings = {
    ...settings,
    internationalPaymentsCurrencyPairs: {
      GB: [{ sourceCurrency: "GBP", currency: "NGN" }],
      IE: [],
    },
  };
  assert.ok(!resolveQuoteFilters({}, sendSettings).currencies.includes("NGN"));
  const sendNg = resolveQuoteFilters({ currency: "NGN" }, sendSettings, "send");
  assert.equal(sendNg.selectedCurrency, "NGN");
  assert.ok(sendNg.currencies.includes("NGN"));
  assert.ok(!sendNg.currencies.includes("EUR"));
  const ireland = resolveQuoteFilters(
    {
      senderCountry: "IE",
      currency: "usd",
      amount: "500",
      days: "7",
      providers: "Revolut",
    },
    settings,
  );
  assert.equal(ireland.sourceCurrency, "EUR");
  assert.equal(ireland.selectedCurrency, "USD");
  assert.deepEqual(ireland.sourceCurrencies, ["EUR"]);
  assert.equal(ireland.selectedAmount, "500");
  assert.equal(ireland.selectedDays, 7);
  assert.equal(ireland.selectedProviders[0], "Revolut:STANDARD");
  assert.equal(ireland.selectedProviders.length, 5);
  assert.deepEqual(
    resolveQuoteFilters({ providers: "invalid" }, settings).selectedProviders,
    DEFAULT_SELECTED_PROVIDERS,
  );
  assert.deepEqual(
    resolveQuoteFilters({ providers: "Revolut:PLUS" }, settings)
      .selectedProviders,
    ["Revolut:PLUS"],
  );
  const independentCurrency = resolveQuoteFilters(
    {
      senderCountry: "GB",
      sourceCurrency: "EUR",
      currency: "GBP",
    },
    settings,
  );
  assert.equal(independentCurrency.senderCountry, "GB");
  assert.equal(independentCurrency.sourceCurrency, "EUR");
  assert.equal(independentCurrency.selectedCurrency, "GBP");
  assert.ok(independentCurrency.currencies.includes("GBP"));
  assert.equal(
    isQuoteProviderSelected({ provider: "Revolut", plan: "PLUS" }, [
      "Revolut:PLUS",
    ]),
    true,
  );
  assert.equal(
    isQuoteProviderSelected({ provider: "Revolut", plan: "STANDARD" }, [
      "Revolut:PLUS",
    ]),
    false,
  );
  const invalid = resolveQuoteFilters(
    {
      senderCountry: "ES",
      currency: "INVALID",
      amount: "-1",
      days: "999",
    },
    settings,
  );
  assert.deepEqual(invalid, uk);
});

test("quote date selection stays nearest to the requested timestamp across filters", () => {
  const quoteDates = [
    "2026-10-16T12:00:00.000Z",
    "2026-10-15T12:00:00.000Z",
    "2026-10-14T12:00:00.000Z",
  ];
  assert.equal(
    resolveQuoteDate("2026-10-15T12:00:00.000Z", quoteDates),
    "2026-10-15T12:00:00.000Z",
  );
  assert.equal(
    resolveQuoteDate("2026-10-15T11:59:00.000Z", quoteDates),
    "2026-10-15T12:00:00.000Z",
  );
  assert.equal(resolveQuoteDate(null, quoteDates), quoteDates[0]);
});

test("provider filter resolution supports plan and provider selections", () => {
  assert.deepEqual(
    resolveSelectedProviders({ providers: "Revolut:PLUS,Wise" }),
    ["Wise", "Revolut:PLUS"],
  );
  assert.deepEqual(
    resolveSelectedProviders({ providers: "Revolut" }),
    DEFAULT_SELECTED_PROVIDERS.filter((provider) =>
      provider.startsWith("Revolut:"),
    ),
  );
  assert.deepEqual(
    resolveSelectedProviders({ providers: "invalid" }),
    DEFAULT_SELECTED_PROVIDERS,
  );
});

test("Remitly is selectable only for send quotes", () => {
  assert.equal(
    quoteFilterOptions("convert").some(({ value }) => value === "Remitly"),
    false,
  );
  assert.equal(
    quoteFilterOptions("send").some(({ value }) => value === "Remitly"),
    true,
  );
  assert.deepEqual(resolveSelectedProviders({ providers: "Remitly" }, "send"), [
    "Remitly",
  ]);
  assert.deepEqual(
    resolveSelectedProviders({ providers: "Remitly" }, "convert"),
    DEFAULT_SELECTED_PROVIDERS,
  );
  assert.deepEqual(
    resolveQuoteFilters(
      { senderCountry: "GB", providers: "Remitly" },
      {
        amounts: [100],
        internationalPaymentsCurrencyPairs: {
          GB: parseCurrencyPairs(["GBP:EUR"]),
          IE: parseCurrencyPairs(["EUR:GBP"]),
        },
      },
      "send",
    ).selectedProviders,
    ["Remitly"],
  );
});

test("LemFi is selectable only for international payments", () => {
  assert.equal(
    quoteFilterOptions("convert").some(({ value }) => value === "LemFi"),
    false,
  );
  assert.equal(
    quoteFilterOptions("send").some(({ value }) => value === "LemFi"),
    true,
  );
  assert.deepEqual(resolveSelectedProviders({ providers: "LemFi" }, "send"), [
    "LemFi",
  ]);
});

test("Western Union is selectable only for international payments", () => {
  assert.equal(
    quoteFilterOptions("convert").some(
      ({ value }) => value === "Western Union",
    ),
    false,
  );
  assert.equal(
    quoteFilterOptions("send").some(({ value }) => value === "Western Union"),
    true,
  );
  assert.deepEqual(
    resolveSelectedProviders({ providers: "Western Union" }, "send"),
    ["Western Union"],
  );
});
