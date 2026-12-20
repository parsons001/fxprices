import { currencyPairsForCountry } from "../config/currency-pairs.js";

export function configuredCurrencyPairCount(settings) {
  return new Set(
    currencyPairsForCountry(settings, null, "both").map(
      ({ sourceCurrency, currency }) =>
        JSON.stringify([sourceCurrency, currency]),
    ),
  ).size;
}

export function savedQuoteCountForRuns(runs) {
  return runs.reduce(
    (total, run) =>
      total + (Number.isFinite(run.quotesRetrieved) ? run.quotesRetrieved : 0),
    0,
  );
}
