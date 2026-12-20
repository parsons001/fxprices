import { test } from "node:test";
import assert from "node:assert/strict";
import { createProviderRunStore } from "../lib/jobs/provider-run-store.js";

function setup() {
  const rows = [];
  const collection = {
    async insertOne(run) {
      rows.push(run);
    },
    async findOne({ _id }) {
      return rows.find((run) => String(run._id) === String(_id)) ?? null;
    },
    async updateOne({ _id, provider }, { $set }) {
      const run = rows.find(
        (row) => String(row._id) === String(_id) && row.provider === provider,
      );
      if (run) Object.assign(run, $set);
      return { matchedCount: run ? 1 : 0 };
    },
  };
  return {
    rows,
    store: createProviderRunStore(async () => ({
      collection: () => collection,
    })),
  };
}

const settings = {
  amounts: [100, 200, 300, 400, 500],
  convertCurrencyPairs: { GB: [{ sourceCurrency: "GBP", currency: "EUR" }] },
  internationalPaymentsCurrencyPairs: { GB: [] },
  providerRequestsPerSecond: { Wise: 2 },
};

test("creates runs with only the requested fields and batch summaries", async () => {
  const { store } = setup();
  const run = await store.create("Wise", ["GB"], settings, "refresh");
  assert.deepEqual(Object.keys(run).sort(), [
    "_id",
    "batches",
    "completedAt",
    "configuration",
    "countries",
    "provider",
    "quotesRetrieved",
    "refreshId",
    "requestsPerSecond",
    "startedAt",
    "status",
  ]);
  assert.deepEqual(
    run.batches.map((batch) => batch.total),
    [2, 2, 1],
  );
  assert.deepEqual(run.batches[0], {
    total: 2,
    succeeded: 0,
    failed: 0,
    status: "queued",
    failures: [],
  });
  assert.equal((await store.run(String(run._id))).refreshId, "refresh");
});

test("empty runs finish immediately and invalid rates fail explicitly", async () => {
  const { store, rows } = setup();
  const run = await store.create("Wise", [], settings, "refresh");
  assert.equal(run.status, "success");
  assert.deepEqual(run.batches, []);
  assert.ok(run.completedAt);
  await assert.rejects(
    store.create(
      "Wise",
      ["GB"],
      { ...settings, providerRequestsPerSecond: { Wise: 0 } },
      "refresh",
    ),
    /requests per second must be positive/,
  );
  assert.equal(rows.length, 1);
});

test("updates a run and reports missing records", async () => {
  const { store } = setup();
  const run = await store.create("Wise", ["GB"], settings, "refresh");
  await store.update(run, { status: "running" });
  assert.equal((await store.run(String(run._id))).status, "running");
  await assert.rejects(
    store.update({ ...run, provider: "Revolut" }, { status: "running" }),
    /not found/,
  );
});
