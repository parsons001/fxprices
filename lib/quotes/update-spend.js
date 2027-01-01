import { getCurrencySettings } from "../config/currencies.js";
import {
  currencyPairsForCountry,
  isCurrencyPairSupported,
} from "../config/currency-pairs.js";
import { fetchProviderQuotes } from "./fetch-provider-quotes.js";
import { fetchSpend as fetchWiseSpend } from "../jobs/providers/wise/spend/index.js";
import { fetchSpend as fetchVisaSpend } from "../jobs/providers/visa/spend/index.js";
import { fetchSpend as fetchMastercardSpend } from "../jobs/providers/mastercard/spend/index.js";

export async function updateSpend({
  amount,
  currency,
  senderCountry,
  sourceCurrency,
  settings,
  providers,
}) {
  settings ??= await getCurrencySettings();
  if (
    !isCurrencyPairSupported(
      sourceCurrency,
      currency,
      currencyPairsForCountry(settings, senderCountry, "spend"),
    )
  )
    throw new Error("Unsupported transaction and billing currency pair");
  const context = { amount, currency, senderCountry, sourceCurrency };
  return fetchProviderQuotes({
    context,
    mode: "spend",
    settings,
    providers,
    fetchers: [
      {
        provider: "Wise",
        fetchQuotes: (value) => fetchWiseSpend(value, settings),
      },
      {
        provider: "Visa",
        fetchQuotes: (value) => fetchVisaSpend(value, settings),
      },
      {
        provider: "Mastercard",
        fetchQuotes: (value) => fetchMastercardSpend(value, settings),
      },
    ],
  });
}
