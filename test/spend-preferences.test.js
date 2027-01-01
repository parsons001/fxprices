import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

if (process.env.SPEND_PREFERENCES_TEST !== "1") {
  test("quote preferences are shared across pages", () => {
    execFileSync(
      process.execPath,
      ["--experimental-test-module-mocks", fileURLToPath(import.meta.url)],
      {
        env: { ...process.env, SPEND_PREFERENCES_TEST: "1" },
        stdio: "pipe",
      },
    );
  });
} else {
  let update;
  const settings = {
    amounts: [100],
    cardCurrencyPairs: { GB: [{ sourceCurrency: "USD", currency: "GBP" }] },
    convertCurrencyPairs: { GB: [{ sourceCurrency: "GBP", currency: "EUR" }] },
    internationalPaymentsCurrencyPairs: {
      GB: [{ sourceCurrency: "GBP", currency: "USD" }],
    },
  };
  mock.module("../lib/auth-session.js", {
    namedExports: {
      requireSignedInUser: async () => ({
        user: { id: "0123456789abcdef01234567" },
      }),
    },
  });
  mock.module("../lib/config/currencies.js", {
    namedExports: { getCurrencySettings: async () => settings },
  });
  mock.module("../lib/db/mongodb.js", {
    namedExports: {
      getDatabase: async () => ({
        collection: () => ({
          updateOne: async (_query, value) => {
            update = value;
            return { matchedCount: 1 };
          },
        }),
      }),
    },
  });
  const { PATCH } = await import("../app/api/user-preferences/route.js");
  process.env.BETTER_AUTH_URL = "https://example.test";
  const request = (body) =>
    new Request("https://example.test/api/user-preferences", {
      method: "PATCH",
      headers: {
        origin: "https://example.test",
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
  test("saves card filters in the common preferences and accepts all page providers", async () => {
    const body = {
      senderCountry: "GB",
      sourceCurrency: "USD",
      currency: "GBP",
      amount: 100,
      days: 30,
      providers: ["Visa", "Wise", "Remitly"],
    };
    assert.equal((await PATCH(request(body))).status, 200);
    assert.deepEqual(update.$set.quotePreferences.providers, [
      "Visa",
      "Wise",
      "Remitly",
    ]);
    assert.equal(update.$set.spendPreferences, undefined);
    assert.equal(
      (await PATCH(request({ ...body, providers: ["Unknown"] }))).status,
      400,
    );
    assert.equal(
      (
        await PATCH(
          request({ ...body, sourceCurrency: "USD", currency: "EUR" }),
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await PATCH(
          request({ ...body, sourceCurrency: "GBP", currency: "USD" }),
        )
      ).status,
      200,
    );
    assert.equal(
      (
        await PATCH(
          request({ ...body, sourceCurrency: "GBP", currency: "EUR" }),
        )
      ).status,
      200,
    );
  });
}
