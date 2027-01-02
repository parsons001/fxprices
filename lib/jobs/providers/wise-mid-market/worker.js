import { fetchMidMarketRates } from "./index.js";

export async function fetchMidMarketResult(context, run) {
  const { rates, missingPairs } = await fetchMidMarketRates(
    run.countries,
    run.configuration,
  );
  if (
    !Array.isArray(rates) ||
    !Array.isArray(missingPairs) ||
    (!rates.length && !missingPairs.length)
  )
    throw new Error("Wise returned no configured mid-market rates");

  return {
    ...context,
    fetchedAt: new Date().toISOString(),
    rates,
    savedCount: rates.length,
    errors:
      rates.length || !missingPairs.length
        ? []
        : [{ message: "Wise returned no configured mid-market rates" }],
    partialFailures: missingPairs.map(({ sourceCurrency, currency }) => ({
      ...context,
      sourceCurrency,
      currency,
      reason: `Wise rate missing for ${sourceCurrency}:${currency}`,
    })),
  };
}

export const midMarketResultHandler = {
  collection: "mid_market_rates",
  fetch: fetchMidMarketResult,
  operations(run, result) {
    return result.rates.map((rate) => ({
      updateOne: {
        filter: {
          runId: run.refreshId,
          sourceCurrency: rate.sourceCurrency,
          currency: rate.currency,
        },
        update: {
          $set: {
            provider: run.provider,
            runId: run.refreshId,
            providerRunId: run._id,
            sourceCurrency: rate.sourceCurrency,
            currency: rate.currency,
            rate: rate.rate,
            rateAt: rate.rateAt,
            fetchedAt: new Date(result.fetchedAt),
          },
        },
        upsert: true,
      },
    }));
  },
};
