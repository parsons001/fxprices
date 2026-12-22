// Read-side comparison view only: provider jobs and stored snapshots stay independent.
export function providerSnapshotViews(documents, { history = false } = {}) {
  const groups = new Map();
  for (const document of documents) {
    const key = [
      document.senderCountry,
      document.sourceCurrency,
      document.currency,
      document.amount,
      history
        ? (document.runId ?? document.snapshotGroupId ?? String(document._id))
        : "latest",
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
      if (!byProvider.has(document.provider))
        byProvider.set(document.provider, document);
    }
    const quoteData = [...byProvider].map(([provider, document]) => {
      return {
        quotes: document.quotes.filter((quote) => quote.provider === provider),
        quoteEstimates: document.quoteEstimates.filter(
          (estimate) =>
            estimate.provider === provider &&
            provider !== "LemFi" &&
            provider !== "Western Union",
        ),
      };
    });
    const quotes = quoteData.flatMap((data) => data.quotes);
    const midMarketRate =
      quotes.find((quote) => quote.provider === "Wise")?.rate ?? null;
    const { provider, jobId, snapshotGroupId, ...base } = group[0];
    return {
      ...base,
      midMarketRate,
      quotes,
      quoteEstimates: quoteData.flatMap((data) => data.quoteEstimates),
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
