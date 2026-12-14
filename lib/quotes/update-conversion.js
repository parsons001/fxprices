import { isQuoteExcluded } from "../config/quote-exclusions.js";
import { storageErrorMessage } from "../db/storage-error.js";
import { senderConfig, SENDER_COUNTRIES } from "../config/sender-countries.js";
import {
  currencyPairsForCountry,
  isCurrencyPairSupported,
} from "../config/currency-pairs.js";
import { conversionStore } from "../db/conversion-store.js";
import { getCurrencySettings } from "../config/currencies.js";
import { quoteConfigurationUnavailable } from "../api/configuration-error.js";
import { parseQuoteRequest } from "./quote-request.js";
import { trackProviderRequest } from "../providers/shared/track-request.js";
import { fetchConversion as fetchWiseConversion } from "../providers/wise/conversion/index.js";
import { fetchConversion as fetchRevolutConversion } from "../providers/revolut/conversion/index.js";

export async function fetchAndStoreConversion(
  request,
  settingsProvider = getCurrencySettings,
) {
  let settings;
  try {
    settings = await settingsProvider();
  } catch (error) {
    return quoteConfigurationUnavailable("Conversion quote", error);
  }
  const query = new URL(request.url).searchParams;
  const senderCountry = (query.get("senderCountry") ?? "GB").toUpperCase();
  if (!Object.hasOwn(SENDER_COUNTRIES, senderCountry))
    return Response.json(
      { error: "Unsupported sending country" },
      { status: 400 },
    );
  const { amount, currency, sourceCurrency } = parseQuoteRequest(
    query,
    senderConfig(senderCountry).currency,
    senderCountry,
    settings,
  );
  const currencyPairs = currencyPairsForCountry(settings, senderCountry);
  if (
    !settings.amounts.includes(amount) ||
    !sourceCurrency ||
    !isCurrencyPairSupported(sourceCurrency, currency, currencyPairs)
  ) {
    return Response.json(
      {
        error: "Choose a configured currency pair and supported source amount.",
      },
      { status: 400 },
    );
  }
  return Response.json(
    await updateConversion({
      amount,
      currency,
      senderCountry,
      sourceCurrency,
      settings,
    }),
    {
      headers: { "Cache-Control": "no-store" },
    },
  );
}

// Internal batch calls use objects directly, avoiding HTTP/JSON round trips.
export async function updateConversion({
  amount,
  currency,
  senderCountry,
  sourceCurrency = senderConfig(senderCountry).currency,
  settings,
  persist = true,
  providers,
}) {
  settings ??= await getCurrencySettings();
  const currencyPairs = currencyPairsForCountry(settings, senderCountry);
  if (!isCurrencyPairSupported(sourceCurrency, currency, currencyPairs))
    throw new Error("Unsupported source and target currency pair");
  const fetchAllowedProvider = (provider, fetchQuotes) =>
    (providers && !providers.includes(provider)) ||
    isQuoteExcluded(settings, {
      provider,
      senderCountry,
      mode: "convert",
      amount,
      sourceCurrency,
      currency,
    })
      ? null
      : trackProviderRequest(provider, fetchQuotes);
  const context = { amount, currency, senderCountry, sourceCurrency };
  const results = (
    await Promise.all([
      fetchAllowedProvider("Wise", () => fetchWiseConversion(context)),
      fetchAllowedProvider("Revolut", () => fetchRevolutConversion(context)),
    ])
  ).filter(Boolean);
  const result = {
    amount,
    senderCountry,
    sourceCurrency,
    currency,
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
        retryable,
      }) => ({
        provider,
        status,
        durationMs,
        startedAtMs,
        completedAtMs,
        ...(error ? { error, retryable } : {}),
      }),
    ),
  };
  if (!persist) return result;
  try {
    const id = await conversionStore.save(result);
    return { ...result, storage: { saved: true, id } };
  } catch (error) {
    return {
      ...result,
      storage: { saved: false, error: storageErrorMessage(error) },
    };
  }
}
