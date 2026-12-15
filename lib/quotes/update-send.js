import { isQuoteExcluded } from "../config/quote-exclusions.js";
import { storageErrorMessage } from "../db/storage-error.js";
import { senderConfig, SENDER_COUNTRIES } from "../config/sender-countries.js";
import { currencyPairsForCountry } from "../config/currency-pairs.js";
import { sendStore } from "../db/send-store.js";
import { getCurrencySettings } from "../config/currencies.js";
import { quoteConfigurationUnavailable } from "../api/configuration-error.js";
import { parseQuoteRequest } from "./quote-request.js";
import { trackProviderRequest } from "../providers/shared/track-request.js";
import { fetchSend as fetchWiseSend } from "../providers/wise/send/index.js";
import { fetchSend as fetchRevolutSend } from "../providers/revolut/send/index.js";
import { fetchSend as fetchRemitlySend } from "../providers/remitly/send/index.js";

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
  const currencyPairs = currencyPairsForCountry(
    settings,
    senderCountry,
    "send",
  );
  const currencyPair = currencyPairs.find(
    (pair) =>
      pair.sourceCurrency === sourceCurrency && pair.currency === currency,
  );
  const recipientCountry = currencyPair?.destinationCountry;
  if (
    !settings.amounts.includes(amount) ||
    !sourceCurrency ||
    !currencyPair ||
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
  providers,
}) {
  settings ??= await getCurrencySettings();
  const currencyPairs = currencyPairsForCountry(
    settings,
    senderCountry,
    "send",
  );
  const currencyPair = currencyPairs.find(
    (pair) =>
      pair.sourceCurrency === sourceCurrency && pair.currency === currency,
  );
  if (!currencyPair)
    throw new Error("Unsupported source and target currency pair");
  const recipientCountry = currencyPair.destinationCountry;
  if (!recipientCountry)
    throw new Error("Unsupported destination currency for sending.");
  const fetchAllowedProvider = (provider, fetchQuotes) =>
    (providers && !providers.includes(provider)) ||
    isQuoteExcluded(settings, {
      provider,
      senderCountry,
      mode: "send",
      amount,
      sourceCurrency,
      currency,
    })
      ? null
      : trackProviderRequest(provider, fetchQuotes);
  const context = {
    amount,
    currency,
    senderCountry,
    sourceCurrency,
    recipientCountry,
  };
  const results = (
    await Promise.all([
      fetchAllowedProvider("Wise", () => fetchWiseSend(context)),
      fetchAllowedProvider("Revolut", () => fetchRevolutSend(context)),
      fetchAllowedProvider("Remitly", () => fetchRemitlySend(context)),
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
    const id = await sendStore.save(result);
    return { ...result, storage: { saved: true, id } };
  } catch (error) {
    return {
      ...result,
      storage: { saved: false, error: storageErrorMessage(error) },
    };
  }
}
