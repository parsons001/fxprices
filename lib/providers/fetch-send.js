import { isQuoteExcluded } from "../config/quote-exclusions.js";
import { storageErrorMessage } from "../db/storage-error.js";
import { senderConfig, SENDER_COUNTRIES } from "../config/sender-countries.js";
import {
  currencyPairsForCountry,
  isCurrencyPairSupported,
} from "../config/currency-pairs.js";
import { sendStore } from "../db/send-store.js";
import { getCurrencySettings } from "../config/currencies.js";
import { SEND_COUNTRIES } from "../config/send-countries.js";
import { fixedBudgetQuote } from "./revolut-plans.js";
import { quoteConfigurationUnavailable } from "../api/configuration-error.js";
import { parseQuoteRequest } from "./quote-request.js";
import { currencyFractionDigits } from "../utils/format.js";
import { fetchProviderQuotes } from "./fetch-provider-quotes.js";

const COUNTRY_ISO3 = {
  GB: "GBR",
  IE: "IRL",
  AE: "ARE",
  AU: "AUS",
  CA: "CAN",
  ES: "ESP",
  US: "USA",
  PL: "POL",
  RO: "ROU",
  CH: "CHE",
  ZA: "ZAF",
  IN: "IND",
  PH: "PHL",
  BD: "BGD",
  PK: "PAK",
  JP: "JPN",
};

const REMITLY_ESTIMATE_QUERY = `
  query MarketingCalculatorEstimate($input: RemittancePriceEstimateInput!) {
    remittanceEstimate(input: $input) {
      selectionEstimate {
        payOutMethod
        payInMethod
        exchangeRate { baseRate promotionalExchangeRate cappedPromotionalExchangeRateAmount { amount currency } }
        feeBreakdown { finalFeeAmount { amount currency } totalDiscountAmount { amount currency } }
        sendAmountBreakdown { totalSendAmount { amount currency } totalChargeAmount { amount currency } chargeAmountDiscount { amount currency } }
        receiveAmountBreakdown { totalReceiveAmount { amount currency } }
        taxes { type amount { amount currency } merchandising { name infoTitle infoBody } }
        vet { value }
      }
      payOutEstimates { estimates { payOutMethod merchandising { name } fee { finalFeeAmount { amount currency } totalDiscountAmount { amount currency } } } }
    }
  }
`;

let remitlyQueue = Promise.resolve();
let remitlyBlockedUntil = 0;

function retryAfterDuration(value) {
  if (!value) return 60_000;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0)
    return Math.max(1_000, seconds * 1_000);
  const retryAt = Date.parse(value);
  return Number.isFinite(retryAt)
    ? Math.max(1_000, retryAt - Date.now())
    : 60_000;
}

function queueRemitlyRequest(request) {
  const result = remitlyQueue.then(async () => {
    const remaining = remitlyBlockedUntil - Date.now();
    if (remaining > 0)
      throw new Error(
        `Remitly rate limit cooldown active for ${Math.ceil(remaining / 1000)}s`,
      );
    return request();
  });
  remitlyQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

export function remitlySendQuotes(
  data,
  currency,
  amount,
  sourceCurrency = "GBP",
) {
  const estimate = data?.remittanceEstimate?.selectionEstimate;
  const rate = Number(
    estimate?.exchangeRate?.promotionalExchangeRate ??
      estimate?.exchangeRate?.baseRate,
  );
  const fee = estimate?.feeBreakdown?.finalFeeAmount;
  const feeAmount = Number(fee?.amount);
  const receivedAmount = Number(
    estimate?.receiveAmountBreakdown?.totalReceiveAmount?.amount,
  );
  if (
    !estimate?.payOutMethod?.includes("BANK") ||
    !Number.isFinite(rate) ||
    !Number.isFinite(feeAmount) ||
    fee.currency !== sourceCurrency ||
    !Number.isFinite(receivedAmount)
  )
    throw new Error("Bank-deposit quote unavailable");
  return [
    {
      provider: "Remitly",
      option: "Bank deposit",
      rate,
      feeGbp: feeAmount,
      sourceAmount: amount,
      receivedAmount,
    },
  ];
}

export function wiseSendQuotes(data, currency, sourceCurrency = "GBP") {
  const quote =
    Array.isArray(data) &&
    data.find(
      (q) =>
        q.payInMethod === "BALANCE" &&
        q.payOutMethod === "BANK_TRANSFER" &&
        q.sourceCcy === sourceCurrency &&
        q.targetCcy === currency,
    );
  if (
    !quote ||
    ![quote.midRate, quote.total, quote.sourceAmount, quote.targetAmount].every(
      Number.isFinite,
    )
  )
    throw new Error("Balance-to-bank quote unavailable");
  return [
    {
      provider: "Wise",
      option: "Balance to bank account",
      rate: quote.midRate,
      feeGbp: quote.total,
      sourceAmount: quote.sourceAmount,
      receivedAmount: quote.targetAmount,
    },
  ];
}

export function revolutSendQuotes(
  data,
  currency,
  amount,
  sourceCurrency = "GBP",
) {
  const route = data.routes?.find((route) => route.id === "BANK");
  if (
    !route?.plans?.length ||
    data.rate?.from !== sourceCurrency ||
    data.rate?.to !== currency ||
    !Number.isFinite(data.rate.rate)
  )
    throw new Error("Bank-transfer quote unavailable");
  const decimals = currencyFractionDigits(currency);
  const sourceMinorUnit = 10 ** currencyFractionDigits(sourceCurrency);
  return route.plans.map((plan) => {
    if (
      plan.fees?.currency !== sourceCurrency ||
      !Number.isFinite(plan.fees.total)
    )
      throw new Error("Transfer fee details unavailable");
    const sameCurrency = sourceCurrency === currency;
    const fxFeeMinor = Number.isFinite(plan.fees.fx) ? plan.fees.fx : 0;
    const feeGbp =
      (plan.fees.total - (sameCurrency ? fxFeeMinor : 0)) / sourceMinorUnit;
    return {
      provider: "Revolut",
      planId: plan.id,
      option: plan.name,
      calculated: true,
      rate: data.rate.rate,
      feeGbp,
      ...fixedBudgetQuote(amount, feeGbp, data.rate.rate, decimals),
      routeId: route.id,
      transferType: route.transferType ?? null,
      intermediaryFees: route.intermediaryFees ?? false,
      transferFeeGbp: Number.isFinite(plan.fees.transfer)
        ? plan.fees.transfer / sourceMinorUnit
        : null,
      exchangeFeeGbp: sameCurrency
        ? 0
        : Number.isFinite(plan.fees.fx)
          ? plan.fees.fx / sourceMinorUnit
          : null,
    };
  });
}

export async function fetchAndStoreSend(
  request,
  settingsProvider = getCurrencySettings,
) {
  let settings;
  try {
    settings = await settingsProvider();
  } catch (error) {
    return quoteConfigurationUnavailable("Send quote", error);
  }
  const params = new URL(request.url).searchParams;
  const senderCountry = (params.get("senderCountry") ?? "GB").toUpperCase();
  if (!Object.hasOwn(SENDER_COUNTRIES, senderCountry))
    return Response.json(
      { error: "Unsupported sending country" },
      { status: 400 },
    );
  const { amount, currency, sourceCurrency } = parseQuoteRequest(
    params,
    senderConfig(senderCountry).currency,
    senderCountry,
    settings,
  );
  const currencyPairs = currencyPairsForCountry(settings, senderCountry);
  const recipientCountry = SEND_COUNTRIES[currency];
  if (
    !settings.amounts.includes(amount) ||
    !sourceCurrency ||
    !isCurrencyPairSupported(sourceCurrency, currency, currencyPairs) ||
    !recipientCountry
  ) {
    return Response.json(
      { error: "Unsupported sending amount, currency or destination country." },
      { status: 400 },
    );
  }
  return Response.json(
    await updateSend({
      amount,
      currency,
      senderCountry,
      sourceCurrency,
      settings,
    }),
    { headers: { "Cache-Control": "no-store" } },
  );
}

// Internal batch calls use objects directly, avoiding HTTP/JSON round trips.
export async function updateSend({
  amount,
  currency,
  senderCountry,
  sourceCurrency = senderConfig(senderCountry).currency,
  settings,
  persist = true,
}) {
  settings ??= await getCurrencySettings();
  const currencyPairs = currencyPairsForCountry(settings, senderCountry);
  if (!isCurrencyPairSupported(sourceCurrency, currency, currencyPairs))
    throw new Error("Unsupported source and target currency pair");
  const recipientCountry = SEND_COUNTRIES[currency];
  async function get(url, options = {}) {
    const response = await fetch(url, {
      ...options,
      headers: {
        Accept: "application/json",
        "locale-code": "en-GB",
        localeCode: "en-GB",
        "Accept-Language": "en-GB",
        "User-Agent": "Mozilla/5.0",
        ...options.headers,
      },
      signal: AbortSignal.timeout(25000),
      cache: "no-store",
    });
    if (!response.ok) {
      if (
        response.status === 429 &&
        new URL(url).hostname === "api.remitly.com"
      ) {
        remitlyBlockedUntil = Math.max(
          remitlyBlockedUntil,
          Date.now() + retryAfterDuration(response.headers.get("retry-after")),
        );
      }
      throw new Error(`Quote unavailable (HTTP ${response.status})`);
    }
    const data = await response.json();
    if (data.message) throw new Error(data.message);
    return data;
  }
  const wiseParams = new URLSearchParams({
    sourceAmount: String(amount),
    sourceCurrency,
    targetCurrency: currency,
    profileType: "PERSONAL",
    profileCountry: senderCountry,
    markers: "FCF_PRICING",
  });
  const revolutParams = new URLSearchParams({
    amount: String(
      Math.round(amount * 10 ** currencyFractionDigits(sourceCurrency)),
    ),
    isRecipientAmount: "false",
    recipientCountry,
    recipientCurrency: currency,
    senderCountry,
    senderCurrency: sourceCurrency,
    localeCode: "en",
    locale: "en-GB",
  });
  const remitlyInput = {
    corridor: {
      source: COUNTRY_ISO3[senderCountry],
      target: COUNTRY_ISO3[recipientCountry],
    },
    cross: {
      sourceCurrency: { alpha3: sourceCurrency },
      targetCurrency: { alpha3: currency },
    },
    amount: String(amount),
    anchor: "SEND",
    purpose: "MARKETING_CALCULATOR",
    explicitCustomerSegment: "STANDARD",
    strictPromo: true,
    payOutMethod: "BANK_DEPOSIT",
  };
  const fetchAllowedProvider = (provider, fetchQuotes) =>
    isQuoteExcluded(settings, {
      provider,
      senderCountry,
      mode: "send",
      amount,
      sourceCurrency,
      currency,
    })
      ? null
      : fetchProviderQuotes(provider, fetchQuotes);
  const results = (
    await Promise.all([
      fetchAllowedProvider("Wise", async () =>
        wiseSendQuotes(
          await get(`https://wise.com/gateway/v1/price?${wiseParams}`),
          currency,
          sourceCurrency,
        ),
      ),
      fetchAllowedProvider("Revolut", async () =>
        revolutSendQuotes(
          await get(
            `https://www.revolut.com/api/remittance/routes?${revolutParams}`,
          ),
          currency,
          amount,
          sourceCurrency,
        ),
      ),
      fetchAllowedProvider("Remitly", () =>
        queueRemitlyRequest(async () => {
          const data = await get("https://api.remitly.com/graphql-public", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Accept: "*/*",
              "Accept-Language": "en",
              Origin: "https://www.remitly.com",
              Referer: "https://www.remitly.com/",
              "remittance-distro-id": "app_id_core",
              "remitly-deviceenvironmentid":
                "3RoCMKap1L0SGQGOsvJdLY0xjWytgrhpCivrKHCpNBezCSIqHimK8HrlFS827vdSWP5CTsnsNzZ8IhxWURjEWn6JbZGQZY46gRbp0s15seuD",
            },
            body: JSON.stringify({
              query: REMITLY_ESTIMATE_QUERY,
              variables: { input: remitlyInput },
            }),
          });
          if (data.errors?.length)
            throw new Error(
              data.errors[0].message ?? "Remitly quote unavailable",
            );
          return remitlySendQuotes(data.data, currency, amount, sourceCurrency);
        }),
      ),
    ])
  ).filter(Boolean);
  const result = {
    amount,
    currency,
    senderCountry,
    sourceCurrency,
    recipientCountry,
    fetchedAt: new Date().toISOString(),
    quotes: results.flatMap((result) => result.quotes),
    errors: results.flatMap((result) =>
      result.status === "failed"
        ? [{ provider: result.provider, message: result.error }]
        : [],
    ),
    providerResults: results.map(
      ({
        provider,
        status,
        durationMs,
        startedAtMs,
        completedAtMs,
        error,
      }) => ({
        provider,
        status,
        durationMs,
        startedAtMs,
        completedAtMs,
        ...(error ? { error } : {}),
      }),
    ),
  };
  if (!persist) return result;
  try {
    const id = await sendStore.save(result);
    return { ...result, storage: { saved: true, id } };
  } catch (error) {
    return {
      ...result,
      storage: { saved: false, error: storageErrorMessage(error) },
    };
  }
}
