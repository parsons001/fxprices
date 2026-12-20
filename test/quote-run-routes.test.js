import { test } from "node:test";
import assert from "node:assert/strict";
import { GET as start } from "../app/api/cron/update-quotes/route.js";

test("starting a refresh requires the cron secret", async (t) => {
  const previous = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "test-secret";
  t.after(() => {
    if (previous === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = previous;
  });
  assert.equal((await start(new Request("https://example.com"))).status, 401);
});
