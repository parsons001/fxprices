import { test } from "node:test";
import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import { createProviderRunStore } from "../lib/jobs/provider-run-store.js";

function fixture() {
  const rows = [];
  for (let refresh = 0; refresh < 12; refresh++) {
    for (const [index, provider] of [
      "Wise",
      "Revolut",
      "Remitly",
      "LemFi",
    ].entries()) {
      rows.push({
        _id: new ObjectId(),
        refreshId: `refresh-${refresh}`,
        provider,
        startedAt: new Date(refresh * 1000 + index),
      });
    }
  }
  // The newest standalone run must also have its own history entry.
  rows.push({
    _id: new ObjectId(),
    provider: "Wise",
    startedAt: new Date(13000),
  });
  const collection = {
    aggregate(pipeline) {
      const groups = new Map();
      for (const row of rows) {
        const id = row.refreshId || row._id;
        const previous = groups.get(id);
        if (!previous || previous.startedAt < row.startedAt)
          groups.set(id, { _id: id, startedAt: row.startedAt });
      }
      const limit = pipeline.find((stage) => "$limit" in stage).$limit;
      return {
        toArray: async () =>
          [...groups.values()]
            .sort((a, b) => b.startedAt - a.startedAt)
            .slice(0, limit),
      };
    },
    find({ $or }) {
      const selected = rows.filter(
        (row) =>
          $or[0].refreshId.$in.includes(row.refreshId) ||
          $or[1]._id.$in.some((id) => String(id) === String(row._id)),
      );
      return {
        sort() {
          return this;
        },
        toArray: async () => selected,
      };
    },
  };
  return {
    rows,
    store: createProviderRunStore(async () => ({
      collection: () => collection,
    })),
  };
}

test("history limits refresh groups without splitting their providers", async () => {
  const { store } = fixture();
  const runs = await store.history(10);
  assert.equal(runs.length, 37);
  for (const id of new Set(runs.map((run) => run.refreshId).filter(Boolean))) {
    assert.deepEqual(
      runs.filter((run) => run.refreshId === id).map((run) => run.provider),
      ["Wise", "Revolut", "Remitly", "LemFi"],
    );
  }
  assert.equal(
    runs.some((run) => run.refreshId === "refresh-2"),
    false,
  );
  assert.equal(
    runs.some(
      (run) => run.refreshId === "refresh-3" && run.provider === "Wise",
    ),
    true,
  );
});

test("history handles an empty collection", async () => {
  const { store, rows } = fixture();
  rows.length = 0;
  assert.deepEqual(await store.history(), []);
});
