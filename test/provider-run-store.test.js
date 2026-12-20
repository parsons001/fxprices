import { test } from "node:test";
import assert from "node:assert/strict";
import { createProviderRunStore } from "../lib/jobs/provider-run-store.js";

function setup() {
  const rows = [];
  const snapshots = { conversion_snapshots: [], send_snapshots: [] };
  const snapshotCollections = Object.fromEntries(
    Object.entries(snapshots).map(([name, documents]) => [
      name,
      {
        async deleteMany({ providerRunId }) {
          for (let index = documents.length - 1; index >= 0; index--) {
            if (documents[index].providerRunId === providerRunId)
              documents.splice(index, 1);
          }
        },
      },
    ]),
  );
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
    async deleteOne({ _id, status }) {
      const index = rows.findIndex(
        (run) =>
          String(run._id) === String(_id) && status.$in.includes(run.status),
      );
      if (index >= 0) rows.splice(index, 1);
      return { deletedCount: index >= 0 ? 1 : 0 };
    },
  };
  return {
    rows,
    snapshots,
    snapshotCollections,
    store: createProviderRunStore(async () => ({
      collection: (name) =>
        name === "provider_runs" ? collection : snapshotCollections[name],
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

test("deletes only a finished provider run and its linked snapshots", async () => {
  const { store, snapshots } = setup();
  const first = await store.create("Wise", ["GB"], settings, "refresh");
  const other = await store.create("Revolut", ["GB"], settings, "refresh");
  await store.update(first, { status: "partial" });
  for (const documents of Object.values(snapshots)) {
    documents.push(
      { providerRunId: String(first._id) },
      { providerRunId: String(other._id) },
    );
  }
  assert.equal(await store.delete(String(first._id).toUpperCase()), "deleted");
  assert.equal(await store.run(String(first._id)), null);
  assert.ok(await store.run(String(other._id)));
  for (const documents of Object.values(snapshots)) {
    assert.deepEqual(documents, [{ providerRunId: String(other._id) }]);
  }
});

test("does not delete active or missing runs", async () => {
  const { store, snapshots } = setup();
  const run = await store.create("Wise", ["GB"], settings, "refresh");
  snapshots.conversion_snapshots.push({ providerRunId: String(run._id) });
  assert.equal(await store.delete(String(run._id)), "active");
  await store.update(run, { status: "running" });
  assert.equal(await store.delete(String(run._id)), "active");
  assert.equal(await store.delete("invalid"), "not-found");
  assert.equal(await store.delete("0123456789abcdef01234567"), "not-found");
  assert.equal(snapshots.conversion_snapshots.length, 1);
  assert.ok(await store.run(String(run._id)));
});

test("keeps the run available for retry when snapshot deletion fails", async (t) => {
  const { store, snapshots, snapshotCollections } = setup();
  const run = await store.create("Wise", ["GB"], settings, "refresh");
  await store.update(run, { status: "failed" });
  snapshots.conversion_snapshots.push({ providerRunId: String(run._id) });
  snapshots.send_snapshots.push({ providerRunId: String(run._id) });
  t.mock.method(snapshotCollections.send_snapshots, "deleteMany", async () => {
    throw new Error("Database unavailable");
  });
  await assert.rejects(store.delete(String(run._id)), /Database unavailable/);
  assert.ok(await store.run(String(run._id)));
  t.mock.restoreAll();
  assert.equal(await store.delete(String(run._id)), "deleted");
  assert.deepEqual(snapshots, { conversion_snapshots: [], send_snapshots: [] });
});
