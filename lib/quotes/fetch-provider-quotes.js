import { isQuoteExcluded } from "../config/quote-exclusions.js";
import { trackProviderRequest } from "../jobs/providers/shared/track-request.js";

export async function fetchProviderQuotes({
  context,
  mode,
  settings,
  providers,
  fetchers,
}) {
  const results = await Promise.all(
    fetchers
      .filter(
        ({ provider }) =>
          (!providers || providers.includes(provider)) &&
          !isQuoteExcluded(settings, { ...context, mode, provider }),
      )
      .map(({ provider, fetchQuotes }) =>
        trackProviderRequest(provider, () => fetchQuotes(context)),
      ),
  );
  return {
    ...context,
    fetchedAt: new Date().toISOString(),
    quotes: results.flatMap((result) => result.quotes),
    errors: results.flatMap((result) =>
      result.status === "failed"
        ? [
            {
              provider: result.provider,
              message: result.error,
              ...(result.httpStatus ? { httpStatus: result.httpStatus } : {}),
              ...(Number.isFinite(result.retryAtMs)
                ? { retryAtMs: result.retryAtMs }
                : {}),
            },
          ]
        : [],
    ),
    providerResults: results.map(
      ({
        provider,
        status,
        durationMs,
        startedAtMs,
        completedAtMs,
        error,
        retryable,
      }) => ({
        provider,
        status,
        durationMs,
        startedAtMs,
        completedAtMs,
        ...(error ? { error, retryable } : {}),
      }),
    ),
  };
}
