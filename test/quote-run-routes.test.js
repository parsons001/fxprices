import { test } from "node:test";
import assert from "node:assert/strict";
import { GET as start } from "../app/api/cron/update-quotes/route.js";
import {
  GET as status,
  POST as resume,
} from "../app/api/cron/runs/[runId]/route.js";
import { providerRunStore } from "../lib/jobs/provider-run-store.js";

function authorize(t) {
  const previous = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "test-secret";
  t.after(() => {
    if (previous === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = previous;
  });
  return { authorization: "Bearer test-secret" };
}

test("start, status and recovery require the cron secret before any database access", async (t) => {
  authorize(t);
  for (const handler of [start, status, resume]) {
    assert.equal(
      (
        await handler(new Request("https://example.com"), {
          params: Promise.resolve({ runId: "missing" }),
        })
      ).status,
      401,
    );
  }
});

test("start rejects unsupported countries before creating a run", async (t) => {
  const response = await start(
    new Request("https://example.com?senderCountry=ES", {
      headers: authorize(t),
    }),
  );
  assert.equal(response.status, 400);
});

test("status exposes progress but omits the saved configuration", async (t) => {
  t.mock.method(providerRunStore, "run", async () => ({
    _id: "id",
    configuration: { private: "not for responses" },
    status: "running",
    progress: { total: 5, completed: 2, pending: 3, failed: 1 },
    token: "private-token",
    attempts: {},
  }));
  const response = await status(
    new Request("https://example.com", { headers: authorize(t) }),
    { params: Promise.resolve({ runId: "id" }) },
  );
  const body = await response.json();
  assert.equal(body.progress.pending, 3);
  assert.equal(body.configuration, undefined);
  assert.equal(body.token, undefined);
  assert.equal(body.attempts, undefined);
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("completed runs do not enqueue more work on resume", async (t) => {
  t.mock.method(providerRunStore, "run", async () => ({
    status: "partial",
    progress: { pending: 0 },
  }));
  const response = await resume(
    new Request("https://example.com", {
      method: "POST",
      headers: authorize(t),
    }),
    { params: Promise.resolve({ runId: "id" }) },
  );
  assert.equal(response.status, 200);
  assert.equal((await response.json()).status, "partial");
});

test("malformed or missing run IDs return 404", async (t) => {
  const response = await status(
    new Request("https://example.com", { headers: authorize(t) }),
    { params: Promise.resolve({ runId: "not-an-id" }) },
  );
  assert.equal(response.status, 404);
});
