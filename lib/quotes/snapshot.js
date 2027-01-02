import { markupFor, quoteLabel } from "../utils/format.js";
import { isQuoteProviderSelected } from "./provider-filters.js";

const PROVIDER_ORDER = {
  Wise: 0,
  Revolut: 1,
  Remitly: 2,
  LemFi: 3,
  "Western Union": 4,
  TapTapSend: 5,
};
const REVOLUT_PLAN_ORDER = {
  STANDARD: 0,
  PLUS: 1,
  PREMIUM: 2,
  METAL: 3,
  ULTRA: 4,
};

export function sortQuotesForDisplay(quotes) {
  return [...quotes].sort((a, b) => {
    const providerOrder =
      (PROVIDER_ORDER[a.provider] ?? Number.MAX_SAFE_INTEGER) -
      (PROVIDER_ORDER[b.provider] ?? Number.MAX_SAFE_INTEGER);
    if (providerOrder) return providerOrder;

    const planOrder =
      (REVOLUT_PLAN_ORDER[a.plan] ?? Number.MAX_SAFE_INTEGER) -
      (REVOLUT_PLAN_ORDER[b.plan] ?? Number.MAX_SAFE_INTEGER);
    if (planOrder) return planOrder;

    return (a.plan ?? "").localeCompare(b.plan ?? "");
  });
}

export function normalizeSnapshots(snapshots = []) {
  return snapshots.map((snapshot) => {
    const safeSnapshot = snapshot ?? {};
    return {
      ...safeSnapshot,
      quotes: Array.isArray(safeSnapshot.quotes) ? safeSnapshot.quotes : [],
      errors: Array.isArray(safeSnapshot.errors) ? safeSnapshot.errors : [],
      storage: safeSnapshot.storage ?? {},
      fetchedAt: safeSnapshot.fetchedAt ?? new Date(0).toISOString(),
    };
  });
}

export function preparePair(pair, selectedProviders) {
  const normalizedPair = {
    ...pair,
    quotes: Array.isArray(pair.quotes) ? pair.quotes : [],
    errors: Array.isArray(pair.errors) ? pair.errors : [],
    storage: pair.storage ?? {},
  };
  const midMarketRate = normalizedPair.midMarketRate;
  const rows = sortQuotesForDisplay(normalizedPair.quotes)
    .filter((quote) => isQuoteProviderSelected(quote, selectedProviders))
    .map((quote) => ({
      ...quote,
      amount: normalizedPair.amount,
      midMarketRate,
      markup: markupFor(quote, midMarketRate),
      label: quoteLabel(quote),
      fetchedAt:
        normalizedPair.providerFetchedAt?.[quote.provider] ??
        normalizedPair.fetchedAt,
    }));
  return { pair: normalizedPair, rows };
}
