import { senderConfig } from "../config/sender-countries.js";
import {
  currencyPairsForCountry,
  isCurrencyPairSupported,
} from "../config/currency-pairs.js";
import { getCurrencySettings } from "../config/currencies.js";
import { fetchProviderQuotes } from "./fetch-provider-quotes.js";
import { fetchConversion as fetchWiseConversion } from "../jobs/providers/wise/conversion/index.js";
import { fetchConversion as fetchRevolutConversion } from "../jobs/providers/revolut/conversion/index.js";

export async function updateConversion({
  amount,
  currency,
  senderCountry,
  sourceCurrency = senderConfig(senderCountry).currency,
  settings,
  providers,
}) {
  settings ??= await getCurrencySettings();
  const currencyPairs = currencyPairsForCountry(settings, senderCountry);
  if (!isCurrencyPairSupported(sourceCurrency, currency, currencyPairs))
    throw new Error("Unsupported source and target currency pair");
  const context = { amount, currency, senderCountry, sourceCurrency };
  return fetchProviderQuotes({
    context,
    mode: "convert",
    settings,
    providers,
    fetchers: [
      { provider: "Wise", fetchQuotes: fetchWiseConversion },
      { provider: "Revolut", fetchQuotes: fetchRevolutConversion },
    ],
  });
}
