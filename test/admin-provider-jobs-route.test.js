import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

if (process.env.ADMIN_PROVIDER_JOBS_TEST !== "1") {
  test("provider jobs endpoint enforces access and handles runs", () => {
    execFileSync(
      process.execPath,
      ["--experimental-test-module-mocks", fileURLToPath(import.meta.url)],
      { env: { ...process.env, ADMIN_PROVIDER_JOBS_TEST: "1" }, stdio: "pipe" },
    );
  });
} else {
  let session = null;
  let sessionError = false;
  let queueError = false;
  let queueFailedProvider = null;
  let settingsError = false;
  const published = [];
  mock.module("../lib/config/currencies.js", {
    namedExports: {
      getCurrencySettings: async () => {
        if (settingsError) throw new Error("Settings unavailable");
        return { amounts: [100] };
      },
    },
  });
  mock.module("../lib/auth.js", {
    namedExports: {
      getAuth: async () => ({
        api: {
          getSession: async () => {
            if (sessionError) throw new Error("Session unavailable");
            return session;
          },
        },
      }),
    },
  });
  mock.module("../lib/jobs/quote-queue.js", {
    namedExports: {
      enqueueProviderRun: async (run, generation) => {
        if (queueError || run.provider === queueFailedProvider)
          throw new Error("Queue unavailable");
        published.push({ run, generation });
      },
    },
  });
  const { providerRunStore } =
    await import("../lib/jobs/provider-run-store.js");
  const { GET, POST, DELETE } =
    await import("../app/api/admin/provider-jobs/[runId]/route.js");
  const { POST: start } =
    await import("../app/api/admin/provider-jobs/route.js");
  const { GET: cronStart } =
    await import("../app/api/cron/update-quotes/route.js");
  const previousUrl = process.env.BETTER_AUTH_URL;
  process.env.BETTER_AUTH_URL = "https://example.test";
  const context = { params: Promise.resolve({ runId: "id" }) };
  const request = (method, origin = "https://example.test") =>
    new Request("https://example.test/api/admin/provider-jobs/id", {
      method,
      headers: {
        origin,
        "content-type": "application/json",
        authorization: "Bearer test-secret",
      },
    });

  test("all methods require an admin session", async (t) => {
    t.mock.method(console, "error", () => {});
    for (const [method, handler] of [
      ["GET", GET],
      ["POST", POST],
      ["DELETE", DELETE],
    ]) {
      session = null;
      assert.equal((await handler(request(method), context)).status, 401);
      sessionError = true;
      assert.equal((await handler(request(method), context)).status, 503);
      sessionError = false;
      session = { user: { role: "standard" } };
      assert.equal((await handler(request(method), context)).status, 403);
    }
  });

  test("GET returns run status without private fields", async (t) => {
    session = { user: { role: "admin" } };
    let run = {
      _id: "id",
      refreshId: "refresh",
      provider: "Wise",
      countries: ["GB"],
      requestsPerSecond: 50,
      configuration: { private: "not for responses" },
      status: "running",
      startedAt: "2026-12-20T17:00:00.000Z",
      completedAt: null,
      quotesRetrieved: 1,
      batches: [{ total: 5, succeeded: 1, failed: 1 }],
      progress: { pending: 3 },
      token: "private-token",
    };
    let databaseError = false;
    t.mock.method(providerRunStore, "run", async () => {
      if (databaseError) throw new Error("Database unavailable");
      return run;
    });
    t.mock.method(console, "error", () => {});
    const response = await GET(request("GET"), context);
    const body = await response.json();
    assert.deepEqual(body, {
      runId: "id",
      refreshId: "refresh",
      provider: "Wise",
      countries: ["GB"],
      requestsPerSecond: 50,
      status: "running",
      startedAt: "2026-12-20T17:00:00.000Z",
      completedAt: null,
      quotesRetrieved: 1,
      batches: [{ total: 5, succeeded: 1, failed: 1 }],
    });
    assert.equal(response.headers.get("cache-control"), "no-store");
    run = null;
    assert.equal((await GET(request("GET"), context)).status, 404);
    databaseError = true;
    assert.equal((await GET(request("GET"), context)).status, 503);
  });

  test("POST resumes unfinished runs and rejects untrusted origins", async (t) => {
    session = { user: { role: "admin" } };
    published.length = 0;
    let run = null;
    t.mock.method(providerRunStore, "run", async () => run);
    t.mock.method(console, "error", () => {});
    assert.equal(
      (await POST(request("POST", "https://untrusted.test"), context)).status,
      403,
    );
    assert.equal((await POST(request("POST"), context)).status, 404);
    run = { _id: "id", provider: "Wise", status: "partial" };
    assert.equal((await POST(request("POST"), context)).status, 200);
    assert.equal(published.length, 0);
    run = { ...run, status: "running" };
    queueError = true;
    assert.equal((await POST(request("POST"), context)).status, 503);
    queueError = false;
    const response = await POST(request("POST"), context);
    assert.equal(response.status, 202);
    assert.equal(
      (await response.json()).statusUrl,
      "/api/admin/provider-jobs/id",
    );
    assert.equal(published.length, 1);
    assert.deepEqual(published[0].run, run);
    assert.match(published[0].generation, /^[a-f\d-]{36}$/);
  });

  test("starting an update requires authorization and reports all provider outcomes", async (t) => {
    const previousSecret = process.env.CRON_SECRET;
    process.env.CRON_SECRET = "test-secret";
    t.after(() => {
      if (previousSecret === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = previousSecret;
      queueFailedProvider = null;
      settingsError = false;
    });
    const created = [];
    published.length = 0;
    t.mock.method(
      providerRunStore,
      "create",
      async (provider, countries, configuration, refreshId) => {
        created.push({ provider, countries, configuration, refreshId });
        return { _id: provider, provider, status: "queued" };
      },
    );
    t.mock.method(console, "error", () => {});

    session = null;
    assert.equal((await start(request("POST"))).status, 401);
    session = { user: { role: "standard" } };
    assert.equal((await start(request("POST"))).status, 403);
    session = { user: { role: "admin" } };
    assert.equal(
      (await start(request("POST", "https://untrusted.test"))).status,
      403,
    );
    assert.equal(created.length, 0);

    const response = await start(request("POST"));
    const result = await response.json();
    assert.equal(response.status, 202);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(
      result.runs.map((run) => run.provider),
      ["Wise", "Revolut", "Remitly"],
    );
    assert.equal(published.length, 3);
    assert.ok(
      created.every(
        (run) =>
          run.refreshId === result.refreshId &&
          run.countries.length > 0 &&
          run.configuration.amounts[0] === 100,
      ),
    );

    queueFailedProvider = "Wise";
    const partial = await start(request("POST"));
    assert.equal(partial.status, 503);
    const partialResult = await partial.json();
    assert.deepEqual(partialResult.runs[0], {
      provider: "Wise",
      runId: "Wise",
      error: "Queue unavailable",
    });
    assert.equal(partialResult.runs[1].status, "queued");

    const cronResponse = await cronStart(request("GET"));
    assert.equal(cronResponse.status, 503);
    assert.equal(
      (await cronResponse.json()).runs[0].error,
      "Queue unavailable",
    );

    settingsError = true;
    const failure = await start(request("POST"));
    assert.equal(failure.status, 503);
    assert.deepEqual(await failure.json(), {
      error: "Provider refresh could not be created.",
    });
  });

  test("DELETE checks origin and reports deletion outcomes", async (t) => {
    session = { user: { role: "admin" } };
    let outcome = "deleted";
    let calls = 0;
    t.mock.method(providerRunStore, "delete", async () => {
      calls++;
      if (outcome === "error") throw new Error("Database unavailable");
      return outcome;
    });
    t.mock.method(console, "error", () => {});
    assert.equal(
      (await DELETE(request("DELETE", "https://untrusted.test"), context))
        .status,
      403,
    );
    assert.equal(calls, 0);
    outcome = "not-found";
    assert.equal((await DELETE(request("DELETE"), context)).status, 404);
    outcome = "active";
    assert.equal((await DELETE(request("DELETE"), context)).status, 409);
    outcome = "error";
    assert.equal((await DELETE(request("DELETE"), context)).status, 500);
    outcome = "unexpected";
    assert.equal((await DELETE(request("DELETE"), context)).status, 500);
    outcome = "deleted";
    assert.equal((await DELETE(request("DELETE"), context)).status, 200);
    if (previousUrl === undefined) delete process.env.BETTER_AUTH_URL;
    else process.env.BETTER_AUTH_URL = previousUrl;
  });
}
