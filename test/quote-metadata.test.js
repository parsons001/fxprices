import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { getTestCurrencySettings } from "./currency-settings-fixture.js";

if (process.env.QUOTE_METADATA_TEST !== "1") {
  test("quote metadata uses configured settings", () => {
    execFileSync(
      process.execPath,
      ["--experimental-test-module-mocks", fileURLToPath(import.meta.url)],
      { env: { ...process.env, QUOTE_METADATA_TEST: "1" }, stdio: "pipe" },
    );
  });
} else {
  let settingsProvider = getTestCurrencySettings;
  mock.module("../lib/config/currencies.js", {
    namedExports: { getCurrencySettings: () => settingsProvider() },
  });
  const { quoteMetadata } = await import("../lib/api/quote-metadata.js");

  test("metadata uses the selected mode and profile currency pairs", async () => {
    const meta = await (await quoteMetadata()).json();
    assert.deepEqual(
      meta,
      await (await quoteMetadata(undefined, { mode: "convert" })).json(),
    );
    assert.equal(meta.currencies.length, 14);
    assert.equal(meta.amountsGbp.length, 5);
    const euroSource = await (
      await quoteMetadata(
        new Request(
          "http://localhost/api/convert/meta?senderCountry=GB&sourceCurrency=EUR",
        ),
      )
    ).json();
    assert.equal(euroSource.sourceCurrency, "EUR");
    assert.ok(euroSource.currencies.includes("GBP"));
    assert.ok(euroSource.sourceCurrencies.includes("GBP"));

    settingsProvider = async () => ({
      amounts: [100],
      convertCurrencyPairs: {
        GB: [{ sourceCurrency: "GBP", currency: "USD" }],
        IE: [{ sourceCurrency: "EUR", currency: "EUR" }],
      },
      internationalPaymentsCurrencyPairs: {
        GB: [{ sourceCurrency: "GBP", currency: "NGN" }],
        IE: [],
      },
      cardCurrencyPairs: {
        GB: [{ sourceCurrency: "USD", currency: "GBP" }],
      },
    });
    const ireland = await (
      await quoteMetadata(
        new Request("http://localhost/api/convert/meta?senderCountry=IE"),
      )
    ).json();
    assert.deepEqual(ireland.sourceCurrencies, ["EUR"]);
    assert.deepEqual(ireland.currencies, ["EUR"]);
    const send = await (
      await quoteMetadata(
        new Request(
          "http://localhost/api/send/meta?senderCountry=GB&sourceCurrency=GBP",
        ),
        { mode: "send" },
      )
    ).json();
    assert.ok(send.currencies.includes("NGN"));
    assert.ok(!meta.currencies.includes("NGN"));
    const spend = await (
      await quoteMetadata(
        new Request("http://localhost/api/spend/meta?senderCountry=GB"),
        { mode: "spend" },
      )
    ).json();
    assert.equal(spend.sourceCurrency, "USD");
    assert.deepEqual(spend.currencies, ["GBP"]);
  });

  test("metadata returns service unavailable when settings fail", async () => {
    settingsProvider = async () => {
      throw new Error("Private quote settings detail");
    };
    const metadata = await quoteMetadata();
    assert.equal(metadata.status, 503);
    assert.equal(
      (await metadata.json()).error,
      "Quote configuration is unavailable.",
    );
  });
}
