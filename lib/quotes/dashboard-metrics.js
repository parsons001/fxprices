import { currencyPairsForCountry } from "../config/currency-pairs.js";

export function configuredCurrencyPairCount(settings) {
  return new Set(
    currencyPairsForCountry(settings, null, "both").map(
      ({ sourceCurrency, currency }) =>
        JSON.stringify([sourceCurrency, currency]),
    ),
  ).size;
}

export function savedQuoteCountForRun(run) {
  return Object.values(run?.totals?.quotes ?? {}).reduce(
    (total, count) => total + (Number.isFinite(count) ? count : 0),
    0,
  );
}
