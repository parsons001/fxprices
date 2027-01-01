import { senderConfig } from "../config/sender-countries.js";
import { currencyPairsForCountry } from "../config/currency-pairs.js";
import { getCurrencySettings } from "../config/currencies.js";
import { fetchProviderQuotes } from "./fetch-provider-quotes.js";
import { fetchSend as fetchWiseSend } from "../jobs/providers/wise/send/index.js";
import { fetchSend as fetchRevolutSend } from "../jobs/providers/revolut/send/index.js";
import { fetchSend as fetchRemitlySend } from "../jobs/providers/remitly/send/index.js";
import { fetchSend as fetchLemfiSend } from "../jobs/providers/lemfi/send/index.js";
import { fetchSend as fetchWesternUnionSend } from "../jobs/providers/western-union/send/index.js";
import { fetchSend as fetchTapTapSendSend } from "../jobs/providers/taptapsend/send/index.js";

export async function updateSend({
  amount,
  currency,
  senderCountry,
  sourceCurrency = senderConfig(senderCountry).currency,
  settings,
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
  const context = {
    amount,
    currency,
    senderCountry,
    sourceCurrency,
    recipientCountry,
  };
  return fetchProviderQuotes({
    context,
    mode: "send",
    settings,
    providers,
    fetchers: [
      { provider: "Wise", fetchQuotes: fetchWiseSend },
      { provider: "Revolut", fetchQuotes: fetchRevolutSend },
      { provider: "Remitly", fetchQuotes: fetchRemitlySend },
      { provider: "LemFi", fetchQuotes: fetchLemfiSend },
      { provider: "Western Union", fetchQuotes: fetchWesternUnionSend },
      {
        provider: "TapTapSend",
        fetchQuotes: (quoteContext) =>
          fetchTapTapSendSend(quoteContext, settings),
      },
    ],
  });
}
