import { test } from "node:test";
import assert from "node:assert/strict";
import {
  enqueueProviderRun,
  PROVIDER_TOPICS,
} from "../lib/jobs/quote-queue.js";
import { createRefreshHandler } from "../lib/api/provider-refresh-handler.js";

const run = {
  _id: "0123456789abcdef01234567",
  provider: "Wise",
  progress: { pending: 20 },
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
test("publish errors are recorded against the recoverable run", async () => {
  let recorded;
  await assert.rejects(
    enqueueProviderRun(run, "generation", {
      publish: async () => {
        throw new Error("Queue unavailable");
      },
      store: {
        publishFailed: async (...args) => {
          recorded = args;
        },
      },
    }),
    /Queue unavailable/,
  );
  assert.deepEqual(recorded, [String(run._id), "Queue unavailable"]);
});
test("empty provider runs do not publish a message", async () => {
  await enqueueProviderRun({ ...run, progress: { pending: 0 } }, undefined, {
    publish: async () => assert.fail("No work"),
  });
});
test("one cron request creates three independent provider runs with shared refresh context", async (t) => {
  const previous = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "test";
  t.after(() => {
    if (previous === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = previous;
  });
  const created = [];
  const queued = [];
  const start = createRefreshHandler({
    settingsProvider: async () => ({ amounts: [100] }),
    store: {
      create: async (provider, countries, configuration, refreshId) => {
        const record = {
          _id: provider,
          provider,
          countries,
          configuration,
          refreshId,
          status: "queued",
        };
        created.push(record);
        return record;
      },
    },
    enqueue: async (record) => {
      queued.push(record.provider);
      if (record.provider === "Revolut") throw new Error("Queue unavailable");
    },
  });
  const response = await start(
    new Request("https://example.com?senderCountry=GB", {
      headers: { authorization: "Bearer test" },
    }),
  );
  const body = await response.json();
  assert.equal(response.status, 503);
  assert.deepEqual(queued, ["Wise", "Revolut", "Remitly"]);
  assert.equal(new Set(created.map((record) => record.refreshId)).size, 1);
  assert.deepEqual(created[0].countries, ["GB"]);
  assert.equal(body.runs[1].error, "Queue unavailable");
  assert.equal(body.runs[2].status, "queued");
});
