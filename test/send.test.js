import { test } from "node:test";
import assert from "node:assert/strict";
import { sendQuotes } from "../lib/jobs/providers/wise/send/pricing.js";
import { sendQuotes as revolutQuotes } from "../lib/jobs/providers/revolut/send/pricing.js";
import { fetchSendData } from "../lib/jobs/providers/remitly/send/api.js";
import { fetchSendData as fetchLemfiSendData } from "../lib/jobs/providers/lemfi/send/api.js";
import { sendQuotes as lemfiQuotes } from "../lib/jobs/providers/lemfi/send/pricing.js";
import { fetchSend as fetchWesternUnionSend } from "../lib/jobs/providers/western-union/send/index.js";
import { alpha2ToAlpha3, alpha3ToAlpha2 } from "../lib/utils/country-codes.js";
import { sendQuotes as tapTapSendQuotes } from "../lib/jobs/providers/taptapsend/send/pricing.js";
import { updateSend } from "../lib/quotes/update-send.js";
import { snapshotDocument } from "../lib/quotes/quote-schema.js";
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

function westernUnionResponse(request, fee = 0.99) {
  const sent = request.sender.send_amount;
  return {
    response_status: { status: 0 },
    sender: request.sender,
    receiver: request.receiver,
    services_groups: [
      {
        service: "500",
        fund_out: "500",
        fund_out_mnem: "MM",
        pay_groups: [{ fund_in: "PA", fx_rate: 999 }],
      },
      {
        service: "50A",
        fund_out: "different-code",
        fund_out_mnem: "DB",
        pay_groups: [
          { fund_in: "CC", fx_rate: 999 },
          {
            fund_in: "PA",
            fx_rate: 117.35,
            send_amount: sent,
            gross_fee: fee,
            gross_amount: Math.round((sent + fee) * 100) / 100,
            receive_amount: Math.round(sent * 117.35),
          },
        ],
      },
    ],
  };
}

test("Western Union selects instant bank transfer to a bank and adjusts for changing fees", async (t) => {
  const amounts = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(
      String(url),
      "https://www.westernunion.com/wuconnect/prices/catalog",
    );
    assert.equal(options.method, "POST");
    const request = JSON.parse(options.body);
    assert.deepEqual(request.receiver, {
      curr_iso3: "INR",
      cty_iso2_ext: "IN",
      cty_iso2: "IN",
    });
    assert.equal(request.sender.cty_iso2_ext, "GB");
    assert.equal(request.sender.curr_iso3, "GBP");
    assert.equal(request.sender.efl_value, "EN");
    assert.deepEqual(request.visitor, { customer_id: "829519249" });
    const sent = request.sender.send_amount;
    amounts.push(sent);
    return Response.json(
      westernUnionResponse(request, sent === 100 ? 1 : 0.99),
    );
  });
  const [quote] = await fetchWesternUnionSend({
    amount: 100,
    senderCountry: "GB",
    sourceCurrency: "GBP",
    recipientCountry: "IN",
    currency: "INR",
  });
  assert.deepEqual(amounts, [100, 99, 99.01]);
  assert.deepEqual(quote, {
    provider: "Western Union",
    rate: 117.35,
    feeGbp: 0.99,
    transferFeeGbp: 0.99,
    sourceAmount: 100,
    receivedAmount: 11619,
  });
  const saved = snapshotDocument({
    quotes: [quote],
    errors: [],
    fetchedAt: new Date(),
  });
  assert.equal(saved.quotes[0].transferFee, 0.99);
  assert.deepEqual(saved.quoteEstimates, []);
});

test("Western Union uses a zero-fee DB quote without requesting an adjusted amount", async (t) => {
  const amounts = [];
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const request = JSON.parse(options.body);
    amounts.push(request.sender.send_amount);
    return Response.json(westernUnionResponse(request, 0));
  });
  const [quote] = await fetchWesternUnionSend({
    amount: 100,
    senderCountry: "GB",
    sourceCurrency: "GBP",
    recipientCountry: "IN",
    currency: "INR",
  });
  assert.deepEqual(amounts, [100]);
  assert.equal(quote.feeGbp, 0);
  assert.equal(quote.rate, 117.35);
  assert.equal(quote.receivedAmount, 11735);
});

test("Western Union falls back to card and adjusts for card fees", async (t) => {
  const amounts = [];
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const request = JSON.parse(options.body);
    const sent = request.sender.send_amount;
    amounts.push(sent);
    const response = westernUnionResponse(request);
    response.services_groups[1].pay_groups = [
      {
        fund_in: "CC",
        fx_rate: 5.2,
        send_amount: sent,
        gross_fee: 2.99,
        gross_amount: Math.round((sent + 2.99) * 100) / 100,
        receive_amount: Math.round(sent * 520) / 100,
      },
    ];
    return Response.json(response);
  });
  const [quote] = await fetchWesternUnionSend({
    amount: 200,
    senderCountry: "IE",
    sourceCurrency: "EUR",
    recipientCountry: "RO",
    currency: "RON",
  });
  assert.deepEqual(amounts, [200, 197.01]);
  assert.equal(quote.rate, 5.2);
  assert.equal(quote.feeGbp, 2.99);
  assert.equal(quote.transferFeeGbp, 2.99);
  assert.equal(quote.sourceAmount, 200);
  assert.equal(quote.receivedAmount, 1024.45);
});

test("Western Union does not fall back to card when PA exists but exceeds its limits", async (t) => {
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const request = JSON.parse(options.body);
    const response = westernUnionResponse(request, 0);
    const bank = response.services_groups[1];
    response.response_status = { status: 1, code: "P0039" };
    bank.max_payout = 2000000;
    Object.assign(bank.pay_groups[1], { min_amount: 0, max_amount: 99 });
    bank.pay_groups[0] = {
      fund_in: "CC",
      fx_rate: 2,
      send_amount: request.sender.send_amount,
      gross_fee: 0,
      gross_amount: request.sender.send_amount,
      receive_amount: 200,
      min_amount: 0,
      max_amount: 100,
    };
    return Response.json(response);
  });
  await assert.rejects(
    fetchWesternUnionSend({
      amount: 100,
      senderCountry: "GB",
      sourceCurrency: "GBP",
      recipientCountry: "IN",
      currency: "INR",
    }),
    /P0039/,
  );
});

test("Western Union accepts the payout warning only for a bank quote within its limits", async (t) => {
  let modify = () => {};
  const amounts = [];
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const request = JSON.parse(options.body);
    amounts.push(request.sender.send_amount);
    const response = westernUnionResponse(request);
    response.response_status = {
      status: 1,
      code: "P0039",
      message: "WARNING.FOUND ITEMS ABOVE MAX PAYOUT",
      long_message: "NO ERRORS--NO WARNINGS.",
    };
    response.services_groups[1].max_payout = 2000000;
    response.services_groups[1].pay_groups.shift();
    Object.assign(response.services_groups[1].pay_groups[0], {
      min_amount: 0,
      max_amount: 15000,
    });
    modify(response);
    return Response.json(response);
  });
  const context = {
    amount: 10000,
    senderCountry: "GB",
    sourceCurrency: "GBP",
    recipientCountry: "PL",
    currency: "PLN",
  };
  const [quote] = await fetchWesternUnionSend(context);
  assert.deepEqual(amounts, [10000, 9999.01]);
  assert.equal(quote.sourceAmount, 10000);
  assert.equal(quote.feeGbp, 0.99);

  for (const change of [
    (response) => {
      response.services_groups[1].pay_groups[0].max_amount = 9999;
    },
    (response) => {
      response.services_groups[1].pay_groups[0].min_amount = 10001;
    },
    (response) => {
      response.services_groups[1].max_payout = 1;
    },
    (response) => {
      delete response.services_groups[1].pay_groups[0].max_amount;
    },
  ]) {
    modify = change;
    await assert.rejects(fetchWesternUnionSend(context), (error) => {
      assert.deepEqual(JSON.parse(error.message), {
        status: 1,
        code: "P0039",
        message: "WARNING.FOUND ITEMS ABOVE MAX PAYOUT",
        long_message: "NO ERRORS--NO WARNINGS.",
      });
      return true;
    });
  }
  modify = (response) => {
    response.response_status.code = "P9999";
  };
  await assert.rejects(fetchWesternUnionSend(context), (error) => {
    assert.equal(JSON.parse(error.message).code, "P9999");
    return true;
  });
  modify = (response) => {
    response.services_groups[1].pay_groups.pop();
  };
  await assert.rejects(
    fetchWesternUnionSend({ ...context, amount: 50000 }),
    (error) => {
      assert.equal(JSON.parse(error.message).code, "P0039");
      return true;
    },
  );
});

test("Western Union reports unavailable methods and malformed or inconsistent quotes", async (t) => {
  let modify;
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const request = JSON.parse(options.body);
    assert.equal(request.sender.cty_iso2_ext, "IE");
    assert.equal(request.sender.curr_iso3, "EUR");
    assert.equal(request.sender.efl_type, undefined);
    const response = westernUnionResponse(request);
    modify(response);
    return Response.json(response);
  });
  const context = {
    amount: 100,
    senderCountry: "IE",
    sourceCurrency: "EUR",
    recipientCountry: "IN",
    currency: "INR",
  };
  for (const [change, message] of [
    [
      (response) => {
        response.services_groups[1].pay_groups = [];
      },
      /no bank transfer or card payment quote for this amount/,
    ],
    [
      (response) => {
        response.response_status.status = 1;
      },
      /"status":1/,
    ],
    [
      (response) => {
        response.receiver.curr_iso3 = "USD";
      },
      /corridor/,
    ],
    [
      (response) => {
        response.services_groups[1].pay_groups[1].gross_fee = null;
      },
      /total charge/,
    ],
    [
      (response) => {
        response.services_groups[1].pay_groups[1].gross_amount = 102;
      },
      /total charge/,
    ],
    [
      (response) => {
        response.services_groups[1].pay_groups[1].fx_rate = 0;
      },
      /Western Union quote unavailable/,
    ],
  ]) {
    modify = change;
    await assert.rejects(fetchWesternUnionSend(context), message);
  }
});

test("Western Union API error details are preserved in provider results", async (t) => {
  const status = {
    status: 2,
    code: "P0123",
    message: "ERROR.EXAMPLE",
    long_message: "Quote unavailable for this corridor",
  };
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ response_status: status }),
  );
  const result = await updateSend({
    amount: 100,
    senderCountry: "GB",
    sourceCurrency: "GBP",
    currency: "EUR",
    providers: ["Western Union"],
    settings: await getTestCurrencySettings(),
  });
  assert.equal(result.quotes.length, 0);
  assert.equal(result.errors[0].provider, "Western Union");
  assert.deepEqual(JSON.parse(result.errors[0].message), status);
  assert.deepEqual(
    JSON.parse(snapshotDocument(result).errors[0].message),
    status,
  );
});

test("Western Union fails when fees exceed the budget or fee bands prevent a match", async (t) => {
  let feeForAmount = () => 101;
  let requests = 0;
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    requests++;
    const request = JSON.parse(options.body);
    return Response.json(
      westernUnionResponse(request, feeForAmount(request.sender.send_amount)),
    );
  });
  const context = {
    amount: 100,
    senderCountry: "GB",
    sourceCurrency: "GBP",
    recipientCountry: "IN",
    currency: "INR",
  };
  await assert.rejects(fetchWesternUnionSend(context), /fee exceeds/);
  feeForAmount = (sent) => (sent === 99 ? 2 : 1);
  requests = 0;
  await assert.rejects(fetchWesternUnionSend(context), /could not match/);
  assert.equal(requests, 4);
  await assert.rejects(
    fetchWesternUnionSend({ ...context, amount: 100.001 }),
    /budget is invalid/,
  );
});

test("LemFi requests the configured source country and currency pair", async (t) => {
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    requests.push(new URL(url));
    return Response.json({ data: {} });
  });
  for (const [senderCountry, sourceCurrency] of [
    ["GB", "GBP"],
    ["IE", "EUR"],
  ]) {
    await fetchLemfiSendData({
      senderCountry,
      sourceCurrency,
      currency: "NGN",
    });
  }
  assert.deepEqual(
    requests.map((url) => [
      url.origin,
      url.pathname,
      Object.fromEntries(url.searchParams),
    ]),
    [
      [
        "https://lemfi.com",
        "/api/exchange-quote",
        { from: "GBP", to: "NGN", country: "United Kingdom", lang: "en" },
      ],
      [
        "https://lemfi.com",
        "/api/exchange-quote",
        { from: "EUR", to: "NGN", country: "Ireland", lang: "en" },
      ],
    ],
  );
});

test("LemFi uses the regular decoded rate without incorporating fees or promotions", () => {
  const response = {
    data: {
      exchange_from: "GBP",
      exchange_to: "INR",
      rate: "3.20228930858954670582588e+21",
      ID: "b2bbb71d-4f03-4b50-a172-8e57bf5901d2",
      transaction_fee: 1.25,
      promotion_rate: { rate: "3.21178842934559672148008e+21" },
    },
  };
  const [quote] = lemfiQuotes(response, {
    amount: 100,
    sourceCurrency: "GBP",
    currency: "INR",
  });
  assert.ok(Math.abs(quote.rate - 117.99) < 1e-10);
  assert.equal(quote.receivedAmount, 11799);
  assert.equal(quote.sourceAmount, 100);
  assert.deepEqual(
    snapshotDocument({ quotes: [quote], errors: [], fetchedAt: new Date() })
      .quoteEstimates,
    [],
  );
  assert.equal(quote.feeGbp, undefined);
  for (const amount of [0, NaN]) {
    assert.throws(
      () =>
        lemfiQuotes(response, {
          amount,
          sourceCurrency: "GBP",
          currency: "INR",
        }),
      /Invalid fixed-budget quote/,
    );
  }
  for (const data of [
    { ...response.data, ID: "abc" },
    { ...response.data, rate: "invalid" },
    { ...response.data, rate: "0" },
    { ...response.data, exchange_to: "USD" },
  ]) {
    assert.throws(
      () =>
        lemfiQuotes(
          { data },
          { amount: 100, sourceCurrency: "GBP", currency: "INR" },
        ),
      /LemFi exchange rate unavailable/,
    );
  }
});

test("TapTapSend adds the cheapest payout fee to the corridor fee within budget", () => {
  const quote = (amount, feeSchedule, options = []) =>
    tapTapSendQuotes(
      {
        rates: {
          availableCountries: [
            {
              isoCountryCode: "GB",
              currency: "GBP",
              corridors: [
                {
                  isoCountryCode: "EG",
                  currency: "EGP",
                  currencyScale: 2,
                  fxRate: "2",
                  feeSchedule,
                },
              ],
            },
          ],
        },
        providerFees: { GB: { EG: options } },
      },
      {
        amount,
        currency: "EGP",
        sourceCurrency: "GBP",
        senderCountry: "GB",
        recipientCountry: "EG",
      },
    )[0];
  const options = [
    { fee: "2.00", currency: "EGP" },
    { fee: "0.50", currency: "EGP" },
    { fee: "0", currency: "USD" },
  ];
  const flat = quote(100, { type: "standard", flatFee: "1.00" }, options);
  assert.equal(flat.feeGbp, 1.5);
  assert.equal(flat.receivedAmount, 197);
  assert.equal(flat.sourceAmount, 100);

  const tiered = {
    type: "tiered",
    tiers: [
      { fee: "1.00", minValue: "0.00" },
      { fee: "2.00", minValue: "150.00" },
    ],
  };
  assert.equal(quote(152, tiered).receivedAmount, 300);
  // Sending 150 would cost 152, so the budget stops just below the tier.
  assert.equal(quote(151.5, tiered).receivedAmount, 299.98);
  assert.equal(quote(151.5, tiered).feeGbp, 1);

  assert.throws(() => quote(1, tiered), /exceeds the selected budget/);
  assert.throws(
    () => quote(100, { type: "standard", feePercent: "1.00" }),
    /unsupported/,
  );
});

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
  for (const total of [-1, 10001]) {
    assert.throws(
      () => revolutSendQuotes(withFees({ currency: "GBP", total }), "EUR", 100),
      /Invalid fixed-budget quote/,
    );
  }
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
test("Send preserves country routing, amount units and provider errors", async (t) => {
  const remitlyAmounts = [];
  let tapTapSendRequests = 0;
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
    if (u.hostname === "lemfi.com") {
      return Response.json({
        data: {
          exchange_from: "GBP",
          exchange_to: "EUR",
          rate: "120",
          ID: "a100-b",
          transaction_fee: 2,
        },
      });
    }
    if (u.hostname === "www.westernunion.com") {
      return Response.json(westernUnionResponse(JSON.parse(options.body)));
    }
    if (u.hostname === "api.taptapsend.com") {
      assert.equal(options.headers["x-device-id"], "web");
      tapTapSendRequests++;
      return Response.json(
        u.pathname.endsWith("provider-fees")
          ? {}
          : {
              availableCountries: [
                {
                  isoCountryCode: "GB",
                  currency: "GBP",
                  corridors: [
                    {
                      isoCountryCode: "ES",
                      currency: "EUR",
                      currencyScale: 2,
                      fxRate: "1.2",
                    },
                  ],
                },
              ],
            },
      );
    }
    assert.equal(u.searchParams.get("amount"), "10000");
    assert.equal(u.searchParams.get("recipientCountry"), "ES");
    assert.equal(options.headers["locale-code"], "en-GB");
    return Response.json(revolut);
  });
  const context = {
    currency: "EUR",
    amount: 100,
    senderCountry: "GB",
    sourceCurrency: "GBP",
    settings: await getTestCurrencySettings(),
  };
  const result = await updateSend(context);
  const snapshot = snapshotDocument(result);
  assert.equal(result.quotes.length, 6);
  assert.equal(
    snapshot.quotes.find(({ provider }) => provider === "LemFi").displayedFee,
    null,
  );
  assert.equal(
    snapshot.quotes.find(({ provider }) => provider === "Wise").transferFee,
    0.4,
  );
  assert.equal(
    snapshot.quotes.find(({ provider }) => provider === "Wise").exchangeFee,
    0.6,
  );
  assert.equal(
    snapshot.quotes.find(({ provider }) => provider === "Revolut").exchangeFee,
    0.5,
  );
  assert.equal(
    snapshot.quotes.find(({ provider }) => provider === "Revolut").transferFee,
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
  assert.equal(snapshot.recipientCountry, "ES");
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
      { provider: "LemFi", status: "success", timed: true },
      { provider: "Western Union", status: "success", timed: true },
      { provider: "TapTapSend", status: "success", timed: true },
    ],
  );
  await updateSend({ ...context, amount: 100, providers: ["TapTapSend"] });
  assert.equal(tapTapSendRequests, 2);
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({}, { status: 503 }),
  );
  // A new run has its own settings object, so it requests fresh data.
  const failed = await updateSend({
    ...context,
    settings: { ...context.settings },
  });
  assert.equal(failed.errors.length, 6);
  assert.ok(
    failed.providerResults.every((provider) => provider.status === "failed"),
  );
  assert.ok(
    failed.providerResults.every((provider) =>
      Number.isFinite(provider.durationMs),
    ),
  );
});

test("Send requests same-currency JPY amounts in whole-yen units", async (t) => {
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
    internationalPaymentsCurrencyPairs: {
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
  const result = await updateSend({
    currency: "JPY",
    sourceCurrency: "JPY",
    senderCountry: "GB",
    amount: 10000,
    settings,
  });

  assert.equal(result.quotes[0].feeGbp, 50);
  assert.equal(result.quotes[0].receivedAmount, 9950);
});
