import { test } from "node:test";
import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import { createProviderRunStore } from "../lib/jobs/provider-run-store.js";

function setup() {
  const rows = [];
  const snapshots = {
    conversion_snapshots: [],
    send_snapshots: [],
    spend_snapshots: [],
    mid_market_rates: [],
  };
  const snapshotCollections = Object.fromEntries(
    Object.entries(snapshots).map(([name, documents]) => [
      name,
      {
        async deleteMany({ providerRunId }) {
          for (let index = documents.length - 1; index >= 0; index--) {
            const snapshotRunId = documents[index].providerRunId;
            if (
              snapshotRunId instanceof ObjectId &&
              providerRunId instanceof ObjectId
                ? snapshotRunId.equals(providerRunId)
                : snapshotRunId === providerRunId
            )
              documents.splice(index, 1);
          }
        },
      },
    ]),
  );
  const collection = {
    async insertOne(run) {
      if (
        rows.some(
          (row) =>
            row.refreshId === run.refreshId && row.provider === run.provider,
        )
      )
        throw Object.assign(new Error("Duplicate provider refresh run"), {
          code: 11000,
        });
      if (
        run.scheduleExecutionId !== undefined &&
        rows.some(
          (row) =>
            row.scheduleExecutionId === run.scheduleExecutionId &&
            row.provider === run.provider,
        )
      )
        throw Object.assign(new Error("Duplicate scheduled provider run"), {
          code: 11000,
        });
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

test("rejects duplicate scheduled provider runs without resetting progress", async () => {
  const { store, rows } = setup();
  const run = await store.create(
    "Wise",
    ["GB"],
    settings,
    "refresh-one",
    "execution-one",
  );
  assert.equal(run.scheduleExecutionId, "execution-one");
  await store.update(run, { status: "running", quotesRetrieved: 10 });
  await assert.rejects(
    store.create("Wise", ["GB"], settings, "refresh-two", "execution-one"),
    { code: 11000 },
  );
  assert.equal(rows.length, 1);
  assert.equal(run.status, "running");
  assert.equal(run.quotesRetrieved, 10);
  const otherProvider = await store.create(
    "Revolut",
    ["GB"],
    settings,
    "refresh-one",
    "execution-one",
  );
  const otherRefresh = await store.create(
    "Wise",
    ["GB"],
    settings,
    "refresh-two",
    "execution-two",
  );
  assert.notEqual(String(otherProvider._id), String(run._id));
  assert.notEqual(String(otherRefresh._id), String(run._id));
  assert.equal(rows.length, 3);
});

test("allows multiple manual runs for a provider", async () => {
  const { store, rows } = setup();
  await store.create("Wise", ["GB"], settings, "first");
  await store.create("Wise", ["GB"], settings, "second");
  await assert.rejects(store.create("Wise", ["GB"], settings, "first"), {
    code: 11000,
  });
  assert.equal(rows.length, 2);
  assert.ok(rows.every((run) => !Object.hasOwn(run, "scheduleExecutionId")));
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

test("finds the latest run for each provider without a global limit", async () => {
  const rows = [
    { _id: 1, provider: "Wise", startedAt: 1, quotesRetrieved: 5 },
    { _id: 2, provider: "Wise", startedAt: 2, quotesRetrieved: 10 },
    { _id: 3, provider: "Wise", startedAt: 2, quotesRetrieved: 12 },
    { _id: 4, provider: "Revolut", startedAt: 0, quotesRetrieved: 20 },
  ];
  const store = createProviderRunStore(async () => ({
    collection: () => ({
      async findOne({ provider }, options) {
        assert.deepEqual(options, {
          projection: { _id: 0, quotesRetrieved: 1 },
          sort: { startedAt: -1, _id: -1 },
        });
        const run = rows
          .filter((row) => row.provider === provider)
          .sort((a, b) => b.startedAt - a.startedAt || b._id - a._id)[0];
        return run ? { quotesRetrieved: run.quotesRetrieved } : null;
      },
    }),
  }));
  assert.deepEqual(await store.latestByProvider(), [
    { quotesRetrieved: 12 },
    { quotesRetrieved: 20 },
  ]);
});

test("deletes only a finished provider run and its linked snapshots", async () => {
  const { store, snapshots } = setup();
  const first = await store.create("Wise", ["GB"], settings, "refresh");
  const other = await store.create("Revolut", ["GB"], settings, "refresh");
  await store.update(first, { status: "partial" });
  for (const documents of Object.values(snapshots)) {
    documents.push({ providerRunId: first._id }, { providerRunId: other._id });
  }
  assert.equal(await store.delete(String(first._id).toUpperCase()), "deleted");
  assert.equal(await store.run(String(first._id)), null);
  assert.ok(await store.run(String(other._id)));
  for (const documents of Object.values(snapshots)) {
    assert.deepEqual(documents, [{ providerRunId: other._id }]);
  }
});

test("does not delete active or missing runs", async () => {
  const { store, snapshots } = setup();
  const run = await store.create("Wise", ["GB"], settings, "refresh");
  snapshots.conversion_snapshots.push({ providerRunId: run._id });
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
  snapshots.conversion_snapshots.push({ providerRunId: run._id });
  snapshots.send_snapshots.push({ providerRunId: run._id });
  t.mock.method(snapshotCollections.send_snapshots, "deleteMany", async () => {
    throw new Error("Database unavailable");
  });
  await assert.rejects(store.delete(String(run._id)), /Database unavailable/);
  assert.ok(await store.run(String(run._id)));
  t.mock.restoreAll();
  assert.equal(await store.delete(String(run._id)), "deleted");
  assert.deepEqual(snapshots, {
    conversion_snapshots: [],
    send_snapshots: [],
    spend_snapshots: [],
    mid_market_rates: [],
  });
});
