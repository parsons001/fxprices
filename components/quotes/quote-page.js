import { attachConversionFees } from "../../lib/quotes/additional-fees.js";
import { resolveQuoteFilters } from "../../lib/quotes/quote-filters.js";
import { conversionStore } from "../../lib/db/conversion-store.js";
import { sendStore } from "../../lib/db/send-store.js";
import { getCurrencySettings } from "../../lib/config/currencies.js";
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
  const sharedSelectedProviders = filterParams.providers
    ? resolveQuoteFilters(filterParams, settings, "send").selectedProviders
    : selectedProviders;
  let snapshots = [];
  let conversionFeesUnavailable = false;
  const store = mode === "send" ? sendStore : conversionStore;
  const historyOptions = {
    senderCountry,
    sourceCurrency,
    days: selectedDays,
    currency: selectedCurrency || null,
    amount: selectedAmount || null,
  };
  const snapshotsPromise = store.history(historyOptions).catch(() => []);
  const conversionsPromise =
    mode === "send"
      ? conversionStore.history(historyOptions).catch(() => {
          conversionFeesUnavailable = true;
          return [];
        })
      : Promise.resolve([]);
  const [historySnapshots, conversions] = await Promise.all([
    snapshotsPromise,
    conversionsPromise,
  ]);
  snapshots = historySnapshots;

  if (mode === "send") {
    snapshots = attachConversionFees(snapshots, conversions);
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
      conversionFeesUnavailable={conversionFeesUnavailable}
      mode={mode}
      snapshots={snapshots}
      selectedDays={selectedDays}
    />
  );
}
