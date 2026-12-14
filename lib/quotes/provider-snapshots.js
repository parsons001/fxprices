import { markupFor } from "../utils/format.js";

// Read-side comparison view only: provider jobs and stored snapshots stay independent.
// Legacy snapshots containing multiple providers remain readable.
export function providerSnapshotViews(documents, { history = false } = {}) {
  const groups = new Map();
  for (const document of documents) {
    const key = [
      document.senderCountry ?? "GB",
      document.sourceCurrency ?? "GBP",
      document.currency,
      document.amount,
      history ? (document.runId ?? String(document._id)) : "latest",
    ].join(":");
    const group = groups.get(key) ?? [];
    group.push(document);
    groups.set(key, group);
  }
  return [...groups.values()].map((group) => {
    group.sort(
      (a, b) =>
        (a.distanceFromTarget ?? 0) - (b.distanceFromTarget ?? 0) ||
        new Date(b.fetchedAt) - new Date(a.fetchedAt) ||
        String(b._id).localeCompare(String(a._id)),
    );
    const byProvider = new Map();
    for (const document of group) {
      const providers = document.provider
        ? [document.provider]
        : [
            ...new Set([
              ...(document.quotes ?? []).map((quote) => quote.provider),
              ...(document.errors ?? []).map((error) => error.provider),
            ]),
          ];
      for (const provider of providers) {
        if (!byProvider.has(provider)) byProvider.set(provider, document);
      }
    }
    const quotes = [...byProvider].flatMap(([provider, document]) =>
      (document.quotes ?? [])
        .filter((quote) => quote.provider === provider)
        .map((quote) => ({
          ...quote,
          fetchedAt: new Date(document.fetchedAt).toISOString(),
        })),
    );
    const midMarketRate =
      quotes.find((quote) => quote.provider === "Wise")?.rate ?? null;
    const { provider, jobId, ...base } = group[0];
    return {
      ...base,
      midMarketRate,
      quotes: quotes.map((quote) => ({
        ...quote,
        markupPct: markupFor(
          { ...quote, sourceAmount: quote.sourceAmount ?? quote.costGbp },
          midMarketRate,
        ),
      })),
      errors: [...byProvider].flatMap(([provider, document]) =>
        (document.errors ?? []).filter((error) => error.provider === provider),
      ),
      providerFetchedAt: Object.fromEntries(
        [...byProvider].map(([provider, document]) => [
          provider,
          new Date(document.fetchedAt).toISOString(),
        ]),
      ),
    };
  });
}
