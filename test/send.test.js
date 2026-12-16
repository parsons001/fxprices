import { test } from "node:test";
import assert from "node:assert/strict";
import { sendQuotes } from "../lib/providers/wise/send/pricing.js";
import { sendQuotes as revolutQuotes } from "../lib/providers/revolut/send/pricing.js";
import { fetchSendData } from "../lib/providers/remitly/send/api.js";
import { alpha2ToAlpha3, alpha3ToAlpha2 } from "../lib/utils/country-codes.js";
import { fetchAndStoreSend } from "../lib/quotes/update-send.js";
import { sendStore } from "../lib/db/send-store.js";
import { conversionDocument } from "../lib/db/conversion-store.js";
import { getTestCurrencySettings } from "./currency-settings-fixture.js";

const wiseSendQuotes = (data, currency, sourceCurrency) =>
  sendQuotes(data, { currency, sourceCurrency });
const revolutSendQuotes = (data, currency, amount, sourceCurrency) =>
  revolutQuotes(data, { currency, amount, sourceCurrency });

const wise = [
  {
    payInMethod: "BALANCE",
    payOutMethod: "BANK_TRANSFER",
    sourceCcy: "GBP",
    targetCcy: "EUR",
    sourceAmount: 100,
    targetAmount: 118.8,
    total: 1,
    flatFee: 0.4,
    variableFee: 0.6,
    midRate: 1.2,
  },
];
const revolut = {
  rate: { from: "GBP", to: "EUR", rate: 1.2 },
  routes: [
    { id: "INTERNAL", plans: [] },
    {
      id: "BANK",
      plans: [
        {
          id: "STANDARD",
          name: "Standard",
          fees: { currency: "GBP", total: 100, transfer: 50, fx: 50 },
        },
      ],
    },
  ],
};
const remitly = {
  data: {
    remittanceEstimate: {
      selectionEstimate: {
        payOutMethod: "BANK_DEPOSIT",
        payInMethod: "BANK_ACCOUNT",
        exchangeRate: { baseRate: "1.2", promotionalExchangeRate: null },
        feeBreakdown: {
          finalFeeAmount: { amount: "1.00", currency: "GBP" },
        },
        sendAmountBreakdown: {
          totalSendAmount: { amount: "100.00", currency: "GBP" },
          totalChargeAmount: { amount: "101.00", currency: "GBP" },
        },
        receiveAmountBreakdown: {
          totalReceiveAmount: { amount: "118.80", currency: "EUR" },
        },
      },
    },
  },
};

test("ISO-2 and ISO-3 country codes map in both directions", () => {
  assert.equal(alpha2ToAlpha3("ng"), "NGA");
  assert.equal(alpha3ToAlpha2("nga"), "NG");
  assert.equal(alpha2ToAlpha3("XOT"), undefined);
});

test("Remitly requests the Nigeria corridor for NGN sends", async (t) => {
  let remitlyInput;
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    remitlyInput = JSON.parse(options.body).variables.input;
    return Response.json({
      data: {
        remittanceEstimate: {
          selectionEstimate: {
            sendAmountBreakdown: {
              totalSendAmount: { amount: "100.00", currency: "GBP" },
              totalChargeAmount: { amount: "100.00", currency: "GBP" },
            },
          },
        },
      },
    });
  });

  await fetchSendData({
    amount: 100,
    currency: "NGN",
    sourceCurrency: "GBP",
    senderCountry: "GB",
    recipientCountry: "NG",
  });

  assert.deepEqual(remitlyInput.corridor, { source: "GBR", target: "NGA" });
  assert.deepEqual(remitlyInput.cross.targetCurrency, { alpha3: "NGN" });
});

test("Send selects balance-to-bank and bank route, deducting quoted fees once", () => {
  assert.equal(wiseSendQuotes(wise, "EUR")[0].receivedAmount, 118.8);
  assert.equal(wiseSendQuotes(wise, "EUR")[0].transferFeeGbp, 0.4);
  assert.equal(wiseSendQuotes(wise, "EUR")[0].variableFeeGbp, 0.6);
  const q = revolutSendQuotes(revolut, "EUR", 100)[0];
  assert.equal(q.receivedAmount, 118.8);
  assert.equal(q.feeGbp, 1);
  assert.equal(q.sourceAmount, 100);
  assert.equal(q.transferFeeGbp, 0.5);
  assert.equal(q.variableFeeGbp, 0.5);
  assert.equal(q.calculated, true);
  assert.throws(() =>
    wiseSendQuotes([{ ...wise[0], payOutMethod: "BALANCE" }], "EUR"),
  );
  assert.throws(() => revolutSendQuotes(revolut, "JPY", 100));
});

test("Wise preserves zero flat fees and reports a missing flat fee as unavailable", () => {
  assert.equal(
    wiseSendQuotes([{ ...wise[0], flatFee: 0 }], "EUR")[0].transferFeeGbp,
    0,
  );
  assert.equal(
    wiseSendQuotes([{ ...wise[0], flatFee: undefined }], "EUR")[0]
      .transferFeeGbp,
    null,
  );
});

test("Wise preserves zero variable fees and reports a missing fee as unavailable", () => {
  assert.equal(
    wiseSendQuotes([{ ...wise[0], variableFee: 0 }], "EUR")[0].variableFeeGbp,
    0,
  );
  assert.equal(
    wiseSendQuotes([{ ...wise[0], variableFee: undefined }], "EUR")[0]
      .variableFeeGbp,
    null,
  );
});

test("Revolut preserves zero fees and reports missing fee components", () => {
  const withFees = (fees) => ({
    ...revolut,
    routes: [
      {
        id: "BANK",
        plans: [{ id: "STANDARD", name: "Standard", fees }],
      },
    ],
  });
  const zero = revolutSendQuotes(
    withFees({ currency: "GBP", total: 0, transfer: 0, fx: 0 }),
    "EUR",
    100,
  )[0];
  assert.equal(zero.transferFeeGbp, 0);
  assert.equal(zero.variableFeeGbp, 0);
  const missing = revolutSendQuotes(
    withFees({ currency: "GBP", total: 0 }),
    "EUR",
    100,
  )[0];
  assert.equal(missing.transferFeeGbp, null);
  assert.equal(missing.variableFeeGbp, null);
});

test("Same-currency Revolut bank transfer excludes FX fees but keeps transfer fees", () => {
  const quote = revolutSendQuotes(
    {
      rate: { from: "AED", to: "AED", rate: 1 },
      routes: [
        {
          id: "BANK",
          plans: [
            {
              id: "STANDARD",
              name: "Standard",
              fees: {
                currency: "AED",
                total: 150,
                transfer: 50,
                fx: 100,
              },
            },
          ],
        },
      ],
    },
    "AED",
    100,
    "AED",
  )[0];
  assert.equal(quote.feeGbp, 0.5);
  assert.equal(quote.receivedAmount, 99.5);
  assert.equal(quote.transferFeeGbp, 0.5);
  assert.equal(quote.variableFeeGbp, 1);
  assert.equal(quote.exchangeFeeGbp, 0);
});

test("Same-currency JPY Revolut bank transfer uses zero-decimal fee units", () => {
  const quote = revolutSendQuotes(
    {
      rate: { from: "JPY", to: "JPY", rate: 1 },
      routes: [
        {
          id: "BANK",
          plans: [
            {
              id: "STANDARD",
              name: "Standard",
              fees: {
                currency: "JPY",
                total: 150,
                transfer: 50,
                fx: 100,
              },
            },
          ],
        },
      ],
    },
    "JPY",
    10000,
    "JPY",
  )[0];
  assert.equal(quote.feeGbp, 50);
  assert.equal(quote.receivedAmount, 9950);
  assert.equal(quote.transferFeeGbp, 50);
  assert.equal(quote.variableFeeGbp, 100);
  assert.equal(quote.exchangeFeeGbp, 0);
});
test("Send uses separate storage, country routing, amount units and provider errors", async (t) => {
  const saved = [];
  const remitlyAmounts = [];
  t.mock.method(sendStore, "save", async (result) => {
    saved.push(conversionDocument(result));
    return "send-id";
  });
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.cache, "no-store");
    const u = new URL(url);
    if (u.hostname === "wise.com") {
      assert.equal(u.searchParams.get("sourceAmount"), "100");
      return Response.json(wise);
    }
    if (u.hostname === "api.remitly.com") {
      assert.equal(u.pathname, "/graphql-public");
      assert.equal(options.method, "POST");
      assert.equal(options.headers.Referer, "https://www.remitly.com/");
      assert.equal(options.headers.Accept, "*/*");
      assert.equal(options.headers["Accept-Language"], "en");
      assert.equal(options.headers["remittance-distro-id"], "app_id_core");
      assert.equal(
        options.headers["remitly-deviceenvironmentid"],
        "3RoCMKap1L0SGQGOsvJdLY0xjWytgrhpCivrKHCpNBezCSIqHimK8HrlFS827vdSWP5CTsnsNzZ8IhxWURjEWn6JbZGQZY46gRbp0s15seuD",
      );
      const body = JSON.parse(options.body);
      assert.equal("operationName" in body, false);
      assert.match(
        body.query,
        /cappedPromotionalExchangeRateAmount[\s\S]*payOutEstimates/,
      );
      assert.deepEqual(body.variables.input, {
        corridor: { source: "GBR", target: "ESP" },
        cross: {
          sourceCurrency: { alpha3: "GBP" },
          targetCurrency: { alpha3: "EUR" },
        },
        amount: body.variables.input.amount,
        anchor: "SEND",
        purpose: "MARKETING_CALCULATOR",
        explicitCustomerSegment: "STANDARD",
        strictPromo: true,
        payOutMethod: "BANK_DEPOSIT",
      });
      remitlyAmounts.push(body.variables.input.amount);
      const requestedAmount = Number(body.variables.input.amount);
      const feeAmount = 1;
      const estimate = remitly.data.remittanceEstimate.selectionEstimate;
      return Response.json({
        ...remitly,
        data: {
          ...remitly.data,
          remittanceEstimate: {
            ...remitly.data.remittanceEstimate,
            selectionEstimate: {
              ...estimate,
              sendAmountBreakdown: {
                totalSendAmount: {
                  amount: requestedAmount.toFixed(2),
                  currency: "GBP",
                },
                totalChargeAmount: {
                  amount: (requestedAmount + feeAmount).toFixed(2),
                  currency: "GBP",
                },
              },
              receiveAmountBreakdown: {
                totalReceiveAmount: {
                  amount: ((requestedAmount - feeAmount) * 1.2).toFixed(2),
                  currency: "EUR",
                },
              },
            },
          },
        },
      });
    }
    assert.equal(u.searchParams.get("amount"), "10000");
    assert.equal(u.searchParams.get("recipientCountry"), "ES");
    assert.equal(options.headers["locale-code"], "en-GB");
    return Response.json(revolut);
  });
  const request = () =>
    new Request("http://localhost/api/send?currency=EUR&amount=100");
  const result = await (
    await fetchAndStoreSend(request(), getTestCurrencySettings)
  ).json();
  assert.equal(result.quotes.length, 3);
  assert.equal(
    saved[0].quotes.find(({ provider }) => provider === "Wise").transferFee,
    0.4,
  );
  assert.equal(
    saved[0].quotes.find(({ provider }) => provider === "Wise").exchangeFee,
    0.6,
  );
  assert.equal(
    saved[0].quotes.find(({ provider }) => provider === "Revolut").exchangeFee,
    0.5,
  );
  assert.equal(
    saved[0].quotes.find(({ provider }) => provider === "Revolut").transferFee,
    0.5,
  );
  assert.deepEqual(remitlyAmounts, ["100.00", "99.00"]);
  assert.deepEqual(
    result.quotes.find(({ provider }) => provider === "Remitly"),
    {
      provider: "Remitly",
      rate: 1.2,
      feeGbp: 1,
      sourceAmount: 100,
      receivedAmount: 117.6,
    },
  );
  assert.equal(result.storage.saved, true);
  assert.equal(saved[0].recipientCountry, "ES");
  assert.deepEqual(
    result.providerResults.map(({ provider, status, durationMs }) => ({
      provider,
      status,
      timed: Number.isFinite(durationMs) && durationMs >= 0,
    })),
    [
      { provider: "Wise", status: "success", timed: true },
      { provider: "Revolut", status: "success", timed: true },
      { provider: "Remitly", status: "success", timed: true },
    ],
  );
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({}, { status: 503 }),
  );
  const failed = await (
    await fetchAndStoreSend(request(), getTestCurrencySettings)
  ).json();
  assert.equal(failed.errors.length, 3);
  assert.ok(
    failed.providerResults.every((provider) => provider.status === "failed"),
  );
  assert.ok(
    failed.providerResults.every((provider) =>
      Number.isFinite(provider.durationMs),
    ),
  );
  assert.equal(failed.storage.saved, true);
});

test("Send quote ingestion returns service unavailable when settings fail", async () => {
  const response = await fetchAndStoreSend(
    new Request("http://localhost/api/send"),
    async () => {
      throw new Error("Private quote settings detail");
    },
  );
  assert.equal(response.status, 503);
  assert.equal(
    (await response.json()).error,
    "Quote configuration is unavailable.",
  );
});

test("Send ingestion defaults to a configured amount", async (t) => {
  t.mock.method(sendStore, "save", async () => "send-id");
  t.mock.method(globalThis, "fetch", async (url) => {
    const parsed = new URL(url);
    if (parsed.hostname === "wise.com") {
      assert.equal(parsed.searchParams.get("sourceAmount"), "250");
      return Response.json([
        {
          payInMethod: "BALANCE",
          payOutMethod: "BANK_TRANSFER",
          sourceCcy: "GBP",
          targetCcy: "EUR",
          midRate: 1.2,
          total: 0,
          sourceAmount: 250,
          targetAmount: 300,
        },
      ]);
    }
    return Response.json({}, { status: 503 });
  });
  const settings = await getTestCurrencySettings();
  const response = await fetchAndStoreSend(
    new Request("http://localhost/api/send?currency=EUR"),
    async () => ({ ...settings, amounts: [250, 500] }),
  );
  const result = await response.json();
  assert.equal(result.amount, 250);
  assert.equal(result.quotes[0].provider, "Wise");
});

test("Send requests same-currency JPY amounts in whole-yen units", async (t) => {
  t.mock.method(sendStore, "save", async () => "send-id");
  t.mock.method(globalThis, "fetch", async (url) => {
    const parsed = new URL(url);
    if (parsed.hostname === "wise.com") return Response.json([]);

    assert.equal(parsed.searchParams.get("amount"), "10000");
    return Response.json({
      rate: { from: "JPY", to: "JPY", rate: 1 },
      routes: [
        {
          id: "BANK",
          plans: [
            {
              id: "STANDARD",
              name: "Standard",
              fees: {
                currency: "JPY",
                total: 150,
                transfer: 50,
                fx: 100,
              },
            },
          ],
        },
      ],
    });
  });
  const settings = {
    amounts: [10000],
    currencyPairs: {
      GB: [
        {
          sourceCurrency: "JPY",
          currency: "JPY",
          destinationCountry: "JP",
        },
      ],
      IE: [
        {
          sourceCurrency: "JPY",
          currency: "JPY",
          destinationCountry: "JP",
        },
      ],
    },
  };
  const response = await fetchAndStoreSend(
    new Request(
      "http://localhost/api/send?currency=JPY&sourceCurrency=JPY&amount=10000",
    ),
    async () => settings,
  );
  const result = await response.json();

  assert.equal(result.quotes[0].feeGbp, 50);
  assert.equal(result.quotes[0].receivedAmount, 9950);
});
