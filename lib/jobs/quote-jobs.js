import { isQuoteExcluded } from "../config/quote-exclusions.js";
import { currencyPairsForCountry } from "../config/currency-pairs.js";

export const PROVIDERS = ["Wise", "Revolut", "Remitly"];
export const MAX_PROVIDER_ATTEMPTS = 4;
export const JOB_LEASE_MS = 180_000;

export function buildQuoteMarkets(countries, settings) {
  return ["convert", "send"].flatMap((mode) =>
    countries.flatMap((senderCountry) =>
      currencyPairsForCountry(settings, senderCountry, mode).flatMap(
        ({ sourceCurrency, currency }) =>
          settings.amounts
            .map((amount) => {
              const context = {
                mode,
                senderCountry,
                sourceCurrency,
                currency,
                amount,
              };
              const providers = (
                mode === "send" ? PROVIDERS : PROVIDERS.slice(0, 2)
              ).filter(
                (provider) =>
                  !isQuoteExcluded(settings, { ...context, provider }),
              );
              return { context, providers };
            })
            .filter((market) => market.providers.length),
      ),
    ),
  );
}

export function buildQuoteJobs(countries, settings) {
  return buildQuoteMarkets(countries, settings).flatMap(
    ({ context, providers }) =>
      providers.map((provider) => ({ context, provider })),
  );
}

export function retryDelay(attempt) {
  return Math.min(300, 10 * 2 ** Math.min(attempt - 1, 5));
}

export const ACTIVE_JOB_STATUSES = ["queued", "running", "retrying"];
export const TERMINAL_JOB_STATUSES = ["succeeded", "failed"];

export function isTerminalJob(job) {
  return TERMINAL_JOB_STATUSES.includes(job.status);
}

export function providerMetricsFromStats(stats = {}) {
  return Object.values(stats).map((metric) => ({
    ...metric,
    averageDurationMs: metric.requests
      ? metric.totalDurationMs / metric.requests
      : null,
    elapsedDurationMs: metric.lastCompletedAtMs - metric.firstStartedAtMs,
  }));
}
