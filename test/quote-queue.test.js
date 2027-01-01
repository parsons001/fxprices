import { test } from "node:test";
import assert from "node:assert/strict";
import {
  enqueueProviderRun,
  PROVIDER_TOPICS,
} from "../lib/jobs/quote-queue.js";
import { startProviderRefresh } from "../lib/jobs/start-provider-refresh.js";
import { providerRunStore } from "../lib/jobs/provider-run-store.js";

const run = {
  _id: "0123456789abcdef01234567",
  provider: "Wise",
  status: "queued",
};
test("one provider run publishes one message regardless of request count", async () => {
  const calls = [];
  await enqueueProviderRun(run, "generation", {
    publish: async (...args) => calls.push(args),
  });
  assert.deepEqual(calls, [
    [
      PROVIDER_TOPICS.Wise,
      { runId: String(run._id), provider: "Wise" },
      { idempotencyKey: `generation:${run._id}` },
    ],
  ]);
});
test("publish errors propagate so the run can be resumed", async () => {
  await assert.rejects(
    enqueueProviderRun(run, "generation", {
      publish: async () => {
        throw new Error("Queue unavailable");
      },
    }),
    /Queue unavailable/,
  );
});
test("empty provider runs do not publish a message", async () => {
  await enqueueProviderRun({ ...run, status: "success" }, undefined, {
    publish: async () => assert.fail("No work"),
  });
});
function configureSettings(t, overrides = {}) {
  const previousUri = process.env.MONGODB_URI;
  const previousConnection = globalThis.fxMongo.connection;
  process.env.MONGODB_URI = "mongodb://unused";
  globalThis.fxMongo.connection = Promise.resolve({
    db: () => ({
      collection: () => ({
        findOne: async () => ({
          settings: {
            amounts: [100],
            convertCurrencyPairs: {},
            internationalPaymentsCurrencyPairs: { GB: [], IE: [] },
            ...overrides,
          },
        }),
      }),
    }),
  });
  t.after(() => {
    if (previousUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = previousUri;
    globalThis.fxMongo.connection = previousConnection;
  });
}

test("refreshes all sender countries", async (t) => {
  configureSettings(t);
  const created = [];
  t.mock.method(
    providerRunStore,
    "create",
    async (provider, countries, configuration, refreshId) => {
      created.push({ provider, countries });
      return { _id: provider, provider, status: "success", refreshId };
    },
  );
  const result = await startProviderRefresh();
  assert.deepEqual(
    result.runs,
    ["Wise", "Revolut", "Remitly", "LemFi", "Western Union", "TapTapSend"].map(
      (provider) => ({
        provider,
        runId: provider,
        status: "success",
      }),
    ),
  );
  assert.deepEqual(
    created.map(({ provider, countries }) => ({ provider, countries })),
    ["Wise", "Revolut", "Remitly", "LemFi", "Western Union", "TapTapSend"].map(
      (provider) => ({
        provider,
        countries: ["GB", "IE"],
      }),
    ),
  );
});

test("an enqueue failure returns run details without stopping other providers", async (t) => {
  configureSettings(t);
  const created = [];
  const attempted = [];
  t.mock.method(
    providerRunStore,
    "create",
    async (provider, countries, configuration, refreshId) => {
      attempted.push(provider);
      const record = {
        _id: provider,
        provider: provider === "Revolut" ? "invalid" : provider,
        countries,
        configuration,
        refreshId,
        status: provider === "Revolut" ? "queued" : "success",
      };
      created.push(record);
      return record;
    },
  );
  const body = await startProviderRefresh();
  assert.deepEqual(attempted, [
    "Wise",
    "Revolut",
    "Remitly",
    "LemFi",
    "Western Union",
    "TapTapSend",
  ]);
  assert.deepEqual(
    created.map((record) => record._id),
    ["Wise", "Revolut", "Remitly", "LemFi", "Western Union", "TapTapSend"],
  );
  assert.equal(new Set(created.map((record) => record.refreshId)).size, 1);
  assert.deepEqual(created[0].countries, ["GB", "IE"]);
  assert.deepEqual(body.runs, [
    { provider: "Wise", runId: "Wise", status: "success" },
    { provider: "Revolut", runId: "Revolut", error: "Invalid quote provider" },
    { provider: "Remitly", runId: "Remitly", status: "success" },
    { provider: "LemFi", runId: "LemFi", status: "success" },
    { provider: "Western Union", runId: "Western Union", status: "success" },
    { provider: "TapTapSend", runId: "TapTapSend", status: "success" },
  ]);
});

test("scheduled refreshes skip stopped providers before creating jobs", async (t) => {
  configureSettings(t, {
    providerScheduledRunsStopped: { "Western Union": true, Wise: false },
  });
  const created = [];
  t.mock.method(providerRunStore, "create", async (provider) => {
    created.push(provider);
    return { _id: provider, provider, status: "success" };
  });
  const result = await startProviderRefresh({ executionId: "scheduled" });
  assert.deepEqual(created, [
    "Wise",
    "Revolut",
    "Remitly",
    "LemFi",
    "TapTapSend",
  ]);
  assert.deepEqual(
    result.runs.find((run) => run.provider === "Western Union"),
    {
      provider: "Western Union",
      status: "skipped",
      reason: "Scheduled runs stopped",
    },
  );
});

test("manual updates can still start a provider with scheduled runs stopped", async (t) => {
  configureSettings(t, {
    providerScheduledRunsStopped: { "Western Union": true },
  });
  const created = [];
  t.mock.method(providerRunStore, "create", async (provider) => {
    created.push(provider);
    return { _id: provider, provider, status: "success" };
  });
  await startProviderRefresh();
  assert.ok(created.includes("Western Union"));
});

test("stopping every provider leaves the scheduler with no jobs to create", async (t) => {
  const providers = [
    "Wise",
    "Revolut",
    "Remitly",
    "LemFi",
    "Western Union",
    "TapTapSend",
  ];
  configureSettings(t, {
    providerScheduledRunsStopped: Object.fromEntries(
      providers.map((provider) => [provider, true]),
    ),
  });
  t.mock.method(providerRunStore, "create", async () =>
    assert.fail("Stopped providers must not create jobs"),
  );
  const result = await startProviderRefresh({ executionId: "scheduled" });
  assert.equal(result.runs.length, providers.length);
  assert.ok(result.runs.every((run) => run.status === "skipped" && !run.error));
});
