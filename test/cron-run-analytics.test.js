import { test } from "node:test";
import assert from "node:assert/strict";
import { providerRunSeries } from "../lib/quotes/cron-run-analytics.js";

test("provider durations share a refresh chart point with unfinished providers left empty", () => {
  const startedAt = new Date("2026-12-18T00:00:00Z");
  assert.deepEqual(
    providerRunSeries([
      { refreshId: "b", provider: "Wise", startedAt, durationMs: null },
      { refreshId: "a", provider: "Revolut", startedAt, durationMs: 2000 },
      { refreshId: "a", provider: "Wise", startedAt, durationMs: 1000 },
    ]),
    [
      { runAt: startedAt.toISOString(), Wise: 1000, Revolut: 2000 },
      { runAt: startedAt.toISOString(), Wise: null },
    ],
  );
});
