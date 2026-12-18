// Shared transport only. Endpoints, parameters and response parsing live with each provider.
export async function fetchJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      Accept: "application/json",
      "locale-code": "en-GB",
      localeCode: "en-GB",
      "Accept-Language": "en-GB",
      "User-Agent": "Mozilla/5.0",
      ...options.headers,
    },
    signal: AbortSignal.timeout(25000),
    cache: "no-store",
  });
  if (!response.ok)
    throw Object.assign(
      new Error(`Quote unavailable (HTTP ${response.status})`),
      { status: response.status },
    );
  const data = await response.json();
  if (data.message) throw new Error(data.message);
  return data;
}

export function fetchConversionJson(url) {
  return fetchJson(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    },
  });
}
