import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

if (process.env.PROVIDER_SCHEDULE_TEST !== "1") {
  test("hourly provider schedule dispatches refreshes safely", () => {
    execFileSync(
      process.execPath,
      ["--experimental-test-module-mocks", fileURLToPath(import.meta.url)],
      { env: { ...process.env, PROVIDER_SCHEDULE_TEST: "1" }, stdio: "pipe" },
    );
  });
} else {
  let failedProvider = null;
  const published = [];
  mock.module("../lib/config/currencies.js", {
    namedExports: {
      getCurrencySettings: async () => ({
        amounts: [100],
        cardCurrencyPairs: { GB: [], IE: [] },
      }),
    },
  });
  mock.module("../lib/jobs/quote-queue.js", {
    namedExports: {
      enqueueProviderRun: async (run) => {
        if (run.provider === failedProvider)
          throw new Error("Queue unavailable");
        published.push(String(run._id));
      },
    },
  });
  const { providerRunStore } =
    await import("../lib/jobs/provider-run-store.js");
  const { POST } =
    await import("../app/api/schedules/provider-refresh/route.js");
  const request = (executionId = "execution-one") =>
    new Request("https://example.test/api/schedules/provider-refresh", {
      method: "POST",
      headers: {
        "ce-specversion": "1.0",
        "ce-type": "com.vercel.schedule.v1beta",
        "ce-source": "/schedule/default/provider-refresh",
        "ce-id": executionId,
        "ce-vssscheduleid": "schedule-id",
        "ce-vssschedulename": "provider-refresh",
        "ce-vssnamespace": "default",
        "ce-vssscheduledat": "2026-12-20T21:00:00.000Z",
        "ce-vssschedulesource": "static",
        "ce-vssexpression": "0 * * * *",
      },
    });

  test("configures an hourly private function", () => {
    const config = JSON.parse(
      readFileSync(new URL("../vercel.json", import.meta.url)),
    );
    assert.deepEqual(config.schedules["provider-refresh"], {
      schedule: "0 * * * *",
      function: "api/schedules/provider-refresh",
    });
    assert.deepEqual(
      config.functions["app/api/schedules/provider-refresh/route.js"]
        .experimentalTriggers,
      [{ type: "schedule/v1beta" }],
    );
  });

  test("rejects malformed and duplicate schedule deliveries", async (t) => {
    const runs = new Map();
    const calls = [];
    const logs = [];
    const delays = [];
    t.mock.method(globalThis, "setTimeout", (callback, delay) => {
      delays.push(delay);
      callback();
      return 0;
    });
    t.mock.method(console, "log", (...args) => logs.push(args));
    published.length = 0;
    t.mock.method(
      providerRunStore,
      "create",
      async (
        provider,
        countries,
        configuration,
        refreshId,
        scheduleExecutionId,
      ) => {
        assert.ok(countries.length);
        assert.deepEqual(configuration, {
          amounts: [100],
          cardCurrencyPairs: { GB: [], IE: [] },
        });
        assert.ok(refreshId);
        calls.push([provider, scheduleExecutionId]);
        const key = JSON.stringify([scheduleExecutionId, provider]);
        if (runs.has(key)) throw new Error("Duplicate scheduled provider run");
        runs.set(key, { _id: key, provider, status: "queued" });
        return runs.get(key);
      },
    );
    assert.equal(
      (await POST(new Request("https://example.test", { method: "POST" })))
        .status,
      400,
    );
    assert.deepEqual(delays, []);
    assert.equal(calls.length, 0);
    assert.equal(logs.length, 0);
    assert.equal((await POST(request())).status, 200);
    assert.deepEqual(delays, [5_000]);
    assert.equal(runs.size, 9);
    assert.equal(published.length, 9);
    const loggedResult = JSON.parse(logs[0][0]);
    assert.equal(loggedResult.scheduleExecutionId, "execution-one");
    assert.ok(loggedResult.refreshId);
    assert.deepEqual(
      loggedResult.runs.map(({ provider, status }) => ({ provider, status })),
      [
        "Wise",
        "Mid-market",
        "Revolut",
        "Remitly",
        "LemFi",
        "Western Union",
        "TapTapSend",
        "Visa",
        "Mastercard",
      ].map((provider) => ({
        provider,
        status: "queued",
      })),
    );
    await assert.rejects(POST(request()), /Duplicate scheduled provider run/);
    assert.ok(JSON.parse(logs[1][0]).runs.every((run) => run.error));
    assert.deepEqual(calls.slice(0, 9), calls.slice(9, 18));
    assert.ok(calls.slice(0, 9).every(([, id]) => id === "execution-one"));
    assert.equal(published.length, 9);
    assert.equal((await POST(request("execution-two"))).status, 200);
    assert.equal(runs.size, 18);
    assert.equal(published.length, 18);
  });

  test("reports a partial enqueue failure", async (t) => {
    const logs = [];
    t.mock.method(console, "log", (...args) => logs.push(args));
    published.length = 0;
    failedProvider = "Wise";
    t.after(() => {
      failedProvider = null;
    });
    t.mock.method(providerRunStore, "create", async (provider) => ({
      _id: provider,
      provider,
      status: "queued",
    }));
    await assert.rejects(POST(request()), /Wise: Queue unavailable/);
    assert.equal(published.length, 8);
    assert.deepEqual(JSON.parse(logs[0][0]).runs[0], {
      provider: "Wise",
      runId: "Wise",
      error: "Queue unavailable",
    });
  });
}
