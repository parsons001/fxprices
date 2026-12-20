import { test } from "node:test";
import assert from "node:assert/strict";
import {
  enqueueProviderRun,
  PROVIDER_TOPICS,
} from "../lib/jobs/quote-queue.js";
import { GET as start } from "../app/api/cron/update-quotes/route.js";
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
function configureSettings(t) {
  const previous = process.env.CRON_SECRET;
  const previousUri = process.env.MONGODB_URI;
  const previousConnection = globalThis.fxMongo.connection;
  process.env.CRON_SECRET = "test";
  process.env.MONGODB_URI = "mongodb://unused";
  globalThis.fxMongo.connection = Promise.resolve({
    db: () => ({
      collection: () => ({
        findOne: async () => ({
          settings: {
            amounts: [100],
            convertCurrencyPairs: {},
            internationalPaymentsCurrencyPairs: { GB: [], IE: [] },
          },
        }),
      }),
    }),
  });
  t.after(() => {
    if (previous === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = previous;
    if (previousUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = previousUri;
    globalThis.fxMongo.connection = previousConnection;
  });
}

test("refreshes all sender countries regardless of country parameters", async (t) => {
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
  for (const query of ["", "?senderCountry=GB", "?senderCountry=ES"]) {
    created.length = 0;
    const response = await start(
      new Request(`https://example.com/${query}`, {
        headers: { authorization: "Bearer test" },
      }),
    );
    assert.equal(response.status, 202);
    assert.deepEqual(
      (await response.json()).runs,
      ["Wise", "Revolut", "Remitly"].map((provider) => ({
        provider,
        runId: provider,
        status: "success",
      })),
    );
    assert.deepEqual(
      created.map(({ provider, countries }) => ({ provider, countries })),
      ["Wise", "Revolut", "Remitly"].map((provider) => ({
        provider,
        countries: ["GB", "IE"],
      })),
    );
  }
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
  const response = await start(
    new Request("https://example.com?senderCountry=GB", {
      headers: { authorization: "Bearer test" },
    }),
  );
  const body = await response.json();
  assert.equal(response.status, 503);
  assert.deepEqual(attempted, ["Wise", "Revolut", "Remitly"]);
  assert.deepEqual(
    created.map((record) => record._id),
    ["Wise", "Revolut", "Remitly"],
  );
  assert.equal(new Set(created.map((record) => record.refreshId)).size, 1);
  assert.deepEqual(created[0].countries, ["GB", "IE"]);
  assert.deepEqual(body.runs, [
    { provider: "Wise", runId: "Wise", status: "success" },
    { provider: "Revolut", runId: "Revolut", error: "Invalid quote provider" },
    { provider: "Remitly", runId: "Remitly", status: "success" },
  ]);
});
