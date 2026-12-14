import { test } from "node:test";
import assert from "node:assert/strict";

const queries = [];
const db = {
  collection(name) {
    assert.equal(name, "quote_jobs");
    return {
      async countDocuments(filter) {
        return filter.status.$in.includes("queued") ? 60 : 100;
      },
      find(filter, options) {
        const query = { filter, options };
        queries.push(query);
        return {
          sort(value) {
            query.sort = value;
            return this;
          },
          skip(value) {
            query.skip = value;
            return this;
          },
          limit(value) {
            query.limit = value;
            return this;
          },
          async toArray() {
            return [
              { _id: "job", provider: "Wise", status: filter.status.$in[0] },
            ];
          },
        };
      },
    };
  },
};
globalThis.fxMongo = { connection: Promise.resolve({ db: () => db }) };
const { quoteJobStore } = await import("../lib/db/quote-job-store.js");

test("dashboard lists active and terminal jobs separately, with filters and bounded pagination", async (t) => {
  const previous = process.env.MONGODB_URI;
  process.env.MONGODB_URI = "mongodb://unused";
  t.after(() => {
    if (previous === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = previous;
  });
  const dashboard = await quoteJobStore.dashboard({
    provider: "Wise",
    runId: "run",
    activePage: 2,
    completedPage: 999,
  });
  assert.equal(dashboard.active.total, 60);
  assert.equal(dashboard.active.page, 2);
  assert.equal(dashboard.completed.page, 4);
  assert.deepEqual(queries[0].filter, {
    provider: "Wise",
    runId: "run",
    status: { $in: ["queued", "running", "retrying"] },
  });
  assert.deepEqual(queries[1].filter.status.$in, ["succeeded", "failed"]);
  assert.equal(queries[0].skip, 25);
  assert.equal(queries[1].skip, 75);
  assert.equal(queries[1].sort.completedAt, -1);
  assert.equal(queries[0].limit, 25);
  assert.equal(queries[0].options.projection.token, 0);
  assert.equal(queries[0].options.projection.result, 0);
});
