import { resolveQuoteFilters } from "../../lib/quotes/quote-filters.js";
import { conversionStore } from "../../lib/db/quote-store.js";
import { sendStore } from "../../lib/db/send-store.js";
import { spendStore } from "../../lib/db/spend-store.js";
import { getCurrencySettings } from "../../lib/config/currencies.js";
import { mergeSelectedProviders } from "../../lib/quotes/provider-filters.js";
import { currencyPairsForCountry } from "../../lib/config/currency-pairs.js";
import { requireSignedInUser } from "../../lib/auth-session.js";
import QuoteContent from "./quote-content";

export default async function QuotePage({
  searchParams = {},
  mode = "convert",
}) {
  const params = await searchParams;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params ?? {})) {
    if (Array.isArray(value))
      value.forEach((entry) => query.append(key, entry));
    else if (value !== undefined) query.set(key, value);
  }
  const session = await requireSignedInUser(
    `/${mode}${query.size ? `?${query.toString()}` : ""}`,
  );
  const settings = await getCurrencySettings();
  const saved = session.user.quotePreferences ?? {};
  const filterParams = {
    ...params,
    senderCountry: params.senderCountry ?? saved.senderCountry,
    sourceCurrency: params.sourceCurrency ?? saved.sourceCurrency,
    currency: params.currency ?? saved.currency,
    amount:
      params.amount ??
      (saved.amount === undefined ? undefined : String(saved.amount)),
    days:
      params.days ??
      (saved.days === undefined ? undefined : String(saved.days)),
    providers: params.providers ?? saved.providers,
  };
  const {
    senderCountry,
    sourceCurrency,
    sourceCurrencies,
    currencies,
    selectedCurrency,
    selectedAmount,
    selectedDays,
    selectedProviders,
  } = resolveQuoteFilters(filterParams, settings, mode);
  const sharedSelectedProviders = mergeSelectedProviders(
    selectedProviders,
    Array.isArray(saved.providers) ? saved.providers : [],
    mode,
  );
  const store =
    mode === "spend"
      ? spendStore
      : mode === "send"
        ? sendStore
        : conversionStore;
  const historyOptions = {
    senderCountry,
    sourceCurrency,
    days: selectedDays,
    currency: selectedCurrency || null,
    amount: selectedAmount || null,
  };
  let snapshots = [];
  let initialLoadError = "";
  try {
    snapshots = await store.history(historyOptions);
  } catch (error) {
    console.error("Saved quote history could not be loaded", error);
    initialLoadError = "Saved quote history could not be loaded.";
  }

  return (
    <QuoteContent
      amounts={settings.amounts}
      currencies={currencies}
      senderCountry={senderCountry}
      sourceCurrency={sourceCurrency}
      sourceCurrencies={sourceCurrencies}
      currencyPairsByCountry={Object.fromEntries(
        Object.keys(settings.convertCurrencyPairs).map((country) => [
          country,
          currencyPairsForCountry(settings, country, mode),
        ]),
      )}
      selectedCurrency={selectedCurrency}
      selectedAmount={selectedAmount}
      selectedProviders={selectedProviders}
      sharedSelectedProviders={sharedSelectedProviders}
      mode={mode}
      snapshots={snapshots}
      initialLoadError={initialLoadError}
      selectedDays={selectedDays}
    />
  );
}
