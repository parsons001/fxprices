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
      retryable: true,
      ...(Number.isInteger(error?.status) ? { httpStatus: error.status } : {}),
      ...(Number.isFinite(error?.retryAtMs)
        ? { retryAtMs: error.retryAtMs }
        : {}),
    };
  }
}
