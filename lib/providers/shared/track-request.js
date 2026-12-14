import { performance } from "node:perf_hooks";

export async function trackProviderRequest(provider, fetchQuotes) {
  const startedAt = performance.now();
  const startedAtMs = Date.now();
  try {
    const quotes = await fetchQuotes();
    return {
      provider,
      status: "success",
      startedAtMs,
      completedAtMs: startedAtMs + performance.now() - startedAt,
      durationMs: performance.now() - startedAt,
      quotes,
    };
  } catch (error) {
    return {
      provider,
      status: "failed",
      startedAtMs,
      completedAtMs: startedAtMs + performance.now() - startedAt,
      durationMs: performance.now() - startedAt,
      quotes: [],
      error: error?.message ?? String(error),
      retryable: isTransientProviderError(error),
    };
  }
}

export function isTransientProviderError(error) {
  const status = Number(
    error?.status ?? error?.message?.match(/HTTP (\d{3})/)?.[1],
  );
  if (status) return status === 408 || status === 429 || status >= 500;
  return (
    ["TimeoutError", "AbortError"].includes(error?.name) ||
    /fetch failed|network|socket|ECONNRESET|ETIMEDOUT|EAI_AGAIN|timed out/i.test(
      error?.message ?? "",
    )
  );
}
