import { test } from "node:test";
import assert from "node:assert/strict";
import { updateConversion } from "../lib/quotes/update-conversion.js";
import { updateSend } from "../lib/quotes/update-send.js";
import { snapshotDocument } from "../lib/quotes/quote-schema.js";
import { parseCurrencyPairs } from "../lib/config/currency-pairs.js";
import { getTestCurrencySettings } from "./currency-settings-fixture.js";

test("Configured currency pairs parse, normalize, deduplicate, and allow identity pairs", () => {
  assert.deepEqual(
    parseCurrencyPairs(["gbp:aed", " EUR : GBP", "GBP:AED", "EUR:EUR"]),
    [
      { sourceCurrency: "GBP", currency: "AED" },
      { sourceCurrency: "EUR", currency: "GBP" },
      { sourceCurrency: "EUR", currency: "EUR" },
    ],
  );
  assert.throws(() => parseCurrencyPairs("GBP:AED"), /must be an array/);
  assert.throws(
    () => parseCurrencyPairs(["GBP:AED", "invalid"]),
    /SOURCE:TARGET/,
  );
});

test("Source currency can differ from profile country for Convert and Send", async (t) => {
  t.mock.method(globalThis, "fetch", async (url) => {
    const u = new URL(url);
    if (u.hostname === "wise.com") {
      assert.equal(u.searchParams.get("sourceCurrency"), "EUR");
      assert.equal(u.searchParams.get("profileCountry"), "GB");
      return Response.json(
        ["BALANCE", "BANK_TRANSFER"].map((payOutMethod) => ({
          payInMethod: "BALANCE",
          payOutMethod,
          sourceCcy: "EUR",
          targetCcy: "GBP",
          midRate: 0.85,
          total: 1,
          sourceAmount: 100,
          targetAmount: 84.15,
        })),
      );
    }
    if (u.pathname.includes("remittance")) {
      assert.equal(u.searchParams.get("senderCountry"), "GB");
      assert.equal(u.searchParams.get("senderCurrency"), "EUR");
      return Response.json({
        rate: { from: "EUR", to: "GBP", rate: 0.85 },
        routes: [
          {
            id: "BANK",
            plans: [
              {
                id: "STANDARD",
                name: "Standard",
                fees: { currency: "EUR", total: 100 },
              },
            ],
          },
        ],
      });
    }
    assert.equal(u.searchParams.get("country"), "GB");
    assert.equal(u.searchParams.get("fromCurrency"), "EUR");
    return Response.json({
      rate: { rate: 0.85 },
      recipient: { currency: "GBP", amount: 8500 },
      plans: [
        {
          id: "STANDARD",
          name: "Standard",
          fees: {
            total: { currency: "EUR", amount: 100 },
            cost: { currency: "EUR", amount: 10100 },
          },
        },
      ],
    });
  });

  const context = {
    senderCountry: "GB",
    sourceCurrency: "EUR",
    currency: "GBP",
    amount: 100,
    settings: await getTestCurrencySettings(),
  };
  const convert = await updateConversion(context);
  const send = await updateSend(context);
  assert.equal(convert.sourceCurrency, "EUR");
  assert.equal(convert.senderCountry, "GB");
  assert.equal(send.sourceCurrency, "EUR");
  assert.equal(send.senderCountry, "GB");
  assert.equal(snapshotDocument(convert).sourceCurrency, "EUR");
  assert.equal(snapshotDocument(send).sourceCurrency, "EUR");
});

test("Country storage requires explicit sender country and source amount", () => {
  const doc = snapshotDocument({
    senderCountry: "IE",
    sourceCurrency: "EUR",
    currency: "GBP",
    amount: 100,
    fetchedAt: new Date().toISOString(),
    quotes: [
      {
        provider: "Revolut",
        sourceAmount: 100,
        receivedAmount: 84,
      },
    ],
    errors: [],
  });
  assert.equal(doc.senderCountry, "IE");
  assert.equal(doc.sourceCurrency, "EUR");
  assert.equal(doc.quotes[0].sourceAmount, 100);
});
test("Ireland requests EUR quotes with correct account country and EUR paid-plan estimates", async (t) => {
  for (const country of ["IE"]) {
    t.mock.method(globalThis, "fetch", async (url, options) => {
      const u = new URL(url);
      if (u.hostname === "wise.com") {
        assert.equal(u.searchParams.get("sourceCurrency"), "EUR");
        assert.equal(u.searchParams.get("profileCountry"), country);
        return Response.json(
          ["BALANCE", "BANK_TRANSFER"].map((payOutMethod) => ({
            payInMethod: "BALANCE",
            payOutMethod,
            sourceCcy: "EUR",
            targetCcy: "GBP",
            midRate: 0.85,
            total: 1,
            sourceAmount: 100,
            targetAmount: 84.15,
          })),
        );
      }
      if (u.hostname === "api.remitly.com") {
        const request = JSON.parse(options.body);
        const sendAmount = Number(request.variables.input.amount);
        assert.equal(request.variables.input.corridor.source, "IRL");
        assert.equal(request.variables.input.corridor.target, "GBR");
        assert.equal(
          request.variables.input.cross.sourceCurrency.alpha3,
          "EUR",
        );
        return Response.json({
          data: {
            remittanceEstimate: {
              selectionEstimate: {
                payOutMethod: "BANK_DEPOSIT",
                exchangeRate: { baseRate: 0.85 },
                feeBreakdown: {
                  finalFeeAmount: { amount: 1, currency: "EUR" },
                },
                sendAmountBreakdown: {
                  totalSendAmount: { amount: sendAmount, currency: "EUR" },
                  totalChargeAmount: {
                    amount: sendAmount + 1,
                    currency: "EUR",
                  },
                },
                receiveAmountBreakdown: {
                  totalReceiveAmount: {
                    amount: (sendAmount - 1) * 0.85,
                    currency: "GBP",
                  },
                },
              },
            },
          },
        });
      }
      if (u.hostname === "lemfi.com") {
        assert.equal(u.searchParams.get("country"), "Ireland");
        assert.equal(u.searchParams.get("from"), "EUR");
        assert.equal(u.searchParams.get("to"), "GBP");
        return Response.json({
          data: {
            exchange_from: "EUR",
            exchange_to: "GBP",
            rate: "85",
            ID: "a100",
          },
        });
      }
      if (u.hostname === "www.westernunion.com") {
        const request = JSON.parse(options.body);
        assert.equal(request.sender.cty_iso2_ext, "IE");
        assert.equal(request.sender.curr_iso3, "EUR");
        assert.equal(request.receiver.cty_iso2_ext, "GB");
        assert.equal(request.receiver.curr_iso3, "GBP");
        const sent = request.sender.send_amount;
        return Response.json({
          response_status: { status: 0 },
          sender: request.sender,
          receiver: request.receiver,
          services_groups: [
            {
              service: "500",
              fund_out: "500",
              fund_out_mnem: "DB",
              pay_groups: [
                {
                  fund_in: "PA",
                  fx_rate: 0.85,
                  send_amount: sent,
                  gross_amount: sent,
                  gross_fee: 0,
                  receive_amount: sent * 0.85,
                },
              ],
            },
          ],
        });
      }
      if (u.hostname === "api.taptapsend.com") {
        return Response.json(
          u.pathname.endsWith("provider-fees")
            ? {}
            : {
                availableCountries: [
                  {
                    isoCountryCode: "IE",
                    currency: "EUR",
                    corridors: [
                      {
                        isoCountryCode: "GB",
                        currency: "GBP",
                        currencyScale: 2,
                        fxRate: "0.85",
                      },
                    ],
                  },
                ],
              },
        );
      }
      if (u.pathname.includes("remittance")) {
        assert.equal(u.searchParams.get("senderCountry"), country);
        assert.equal(u.searchParams.get("senderCurrency"), "EUR");
        assert.equal(u.searchParams.get("recipientCountry"), "GB");
        return Response.json({
          rate: { from: "EUR", to: "GBP", rate: 0.85 },
          routes: [
            {
              id: "BANK",
              plans: [
                {
                  id: "STANDARD",
                  name: "Standard",
                  fees: { currency: "EUR", total: 100 },
                },
              ],
            },
          ],
        });
      }
      assert.equal(u.searchParams.get("country"), country);
      assert.equal(u.searchParams.get("fromCurrency"), "EUR");
      return Response.json({
        rate: { rate: 0.85 },
        recipient: { currency: "GBP", amount: 8500 },
        plans: [
          {
            id: "STANDARD",
            name: "Standard",
            fees: {
              total: { currency: "EUR", amount: 100 },
              cost: { currency: "EUR", amount: 10100 },
            },
          },
        ],
      });
    });
    for (const update of [updateConversion, updateSend]) {
      const result = await update({
        senderCountry: country,
        currency: "GBP",
        amount: 100,
        settings: await getTestCurrencySettings(),
      });
      assert.deepEqual(result.errors, []);
      assert.equal(result.quotes.length, 6);
      assert.equal(result.quotes[1].receivedAmount, 84.15);
      assert.equal(result.sourceCurrency, "EUR");
    }
  }
});
