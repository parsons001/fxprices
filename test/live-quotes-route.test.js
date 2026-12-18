import { test } from "node:test";
import assert from "node:assert/strict";
import { getLiveQuotes } from "../app/api/quotes/live/route.js";

test("Live quote endpoint requires the cron authorization token", async () => {
  const response = await getLiveQuotes(
    new Request("http://localhost/api/quotes/live"),
    async () => {
      throw new Error("Settings should not be loaded");
    },
  );
  assert.equal(response.status, 401);
});

test("Live quote endpoint returns both quote types without saving them", async (t) => {
  const previousSecret = process.env.CRON_SECRET;
  const previousUri = process.env.MONGODB_URI;
  const previousConnection = globalThis.fxMongo.connection;
  process.env.CRON_SECRET = "test-token";
  process.env.MONGODB_URI = "mongodb://unused";
  let databaseAccesses = 0;
  globalThis.fxMongo.connection = Promise.resolve({
    db() {
      databaseAccesses++;
      throw new Error("Live quotes must not access the database");
    },
  });
  t.after(() => {
    if (previousSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = previousSecret;
    if (previousUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = previousUri;
    globalThis.fxMongo.connection = previousConnection;
  });
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const parsed = new URL(url);
    if (parsed.hostname === "wise.com")
      return Response.json([
        {
          payInMethod: "BALANCE",
          payOutMethod: "BALANCE",
          sourceCcy: "GBP",
          targetCcy: "EUR",
          midRate: 1.2,
          targetAmount: 120,
          total: 0,
          sourceAmount: 100,
        },
        {
          payInMethod: "BALANCE",
          payOutMethod: "BANK_TRANSFER",
          sourceCcy: "GBP",
          targetCcy: "EUR",
          midRate: 1.2,
          targetAmount: 120,
          total: 0,
          sourceAmount: 100,
        },
      ]);
    if (parsed.hostname === "api.remitly.com") {
      const request = JSON.parse(options.body);
      const sendAmount = Number(request.variables.input.amount);
      const feeAmount = 1;
      return Response.json({
        data: {
          remittanceEstimate: {
            selectionEstimate: {
              payOutMethod: "BANK_DEPOSIT",
              payInMethod: "BANK_ACCOUNT",
              exchangeRate: { baseRate: 1.2 },
              feeBreakdown: {
                finalFeeAmount: { amount: 1, currency: "GBP" },
              },
              sendAmountBreakdown: {
                totalSendAmount: { amount: sendAmount, currency: "GBP" },
                totalChargeAmount: {
                  amount: sendAmount + feeAmount,
                  currency: "GBP",
                },
              },
              receiveAmountBreakdown: {
                totalReceiveAmount: {
                  amount: (sendAmount - feeAmount) * 1.2,
                  currency: "EUR",
                },
              },
            },
          },
        },
      });
    }
    if (parsed.pathname.includes("exchange/quote"))
      return Response.json({
        rate: { rate: 1.2, weekend: false },
        recipient: { currency: "EUR", amount: 12000 },
        plans: [
          {
            id: "STANDARD",
            name: "Standard",
            fees: {
              total: { currency: "GBP", amount: 0 },
              cost: { currency: "GBP", amount: 10000 },
            },
          },
        ],
      });
    return Response.json({
      rate: { from: "GBP", to: "EUR", rate: 1.2 },
      routes: [
        {
          id: "BANK",
          plans: [
            {
              id: "STANDARD",
              name: "Standard",
              fees: { currency: "GBP", total: 0 },
            },
          ],
        },
      ],
    });
  });

  const response = await getLiveQuotes(
    new Request("http://localhost/api/quotes/live?senderCountry=GB", {
      headers: { authorization: "Bearer test-token" },
    }),
    async () => ({
      amounts: [100],
      convertCurrencyPairs: {
        GB: [{ sourceCurrency: "GBP", currency: "EUR" }],
        IE: [{ sourceCurrency: "GBP", currency: "EUR" }],
      },
      internationalPaymentsCurrencyPairs: {
        GB: [
          { sourceCurrency: "GBP", currency: "EUR", destinationCountry: "ES" },
        ],
        IE: [
          { sourceCurrency: "GBP", currency: "EUR", destinationCountry: "ES" },
        ],
      },
    }),
  );
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.success, true);
  assert.equal(body.results.length, 2);
  assert.ok(body.results.some((result) => result.mode === "convert"));
  assert.ok(body.results.some((result) => result.mode === "send"));
  assert.ok(body.results.every((result) => result.quotes.length >= 2));
  assert.ok(
    body.results
      .find((result) => result.mode === "send")
      .quotes.some((quote) => quote.provider === "Remitly"),
  );
  assert.ok(body.results.every((result) => !("storage" in result)));
  assert.equal(databaseAccesses, 0);
});
