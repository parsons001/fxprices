import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchJson } from "../lib/jobs/providers/shared/http.js";
import { fetchProviderQuotes } from "../lib/quotes/fetch-provider-quotes.js";

test("provider requests use the default user agent unless overridden", async (t) => {
  const agents = [];
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    agents.push(options.headers["User-Agent"]);
    return Response.json({});
  });
  await fetchJson("https://example.com");
  await fetchJson("https://example.com", {
    headers: { "User-Agent": "Custom agent" },
  });
  assert.deepEqual(agents, [
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36",
    "Custom agent",
  ]);
});

test("Retry-After seconds and HTTP dates survive transport and provider wrapping", async (t) => {
  const now = Date.now();
  t.mock.method(Date, "now", () => now);
  for (const [header, expected] of [
    ["120", now + 120000],
    [
      new Date(now + 60000).toUTCString(),
      Math.floor((now + 60000) / 1000) * 1000,
    ],
    ["invalid", undefined],
    [null, undefined],
  ]) {
    t.mock.method(
      globalThis,
      "fetch",
      async () =>
        new Response("", {
          status: 429,
          headers: header === null ? {} : { "Retry-After": header },
        }),
    );
    const result = await fetchProviderQuotes({
      context: {},
      mode: "send",
      settings: {},
      fetchers: [
        {
          provider: "Remitly",
          fetchQuotes: () => fetchJson("https://example.com"),
        },
      ],
    });
    assert.equal(result.errors[0].retryAtMs, expected);
    assert.match(result.errors[0].message, /429/);
  }
});
