import { test } from "node:test";
import assert from "node:assert/strict";
import {
  groupProviderRuns,
  providerRunDurationMs,
  providerRunProgress,
  providerRunSeries,
} from "../lib/quotes/cron-run-analytics.js";

test("derives provider progress from batch results", () => {
  assert.deepEqual(
    providerRunProgress({
      batches: [
        { total: 10, succeeded: 8, failed: 2 },
        { total: 4, succeeded: 0, failed: 0 },
      ],
    }),
    { total: 14, succeeded: 8, failed: 2, completed: 10, pending: 4 },
  );
});

test("groups providers by refresh ID and leaves records without one separate", () => {
  const startedAt = new Date("2026-12-18T00:00:00Z");
  const groups = groupProviderRuns([
    { _id: "a1", refreshId: "a", provider: "Wise", startedAt },
    { _id: "b1", refreshId: "b", provider: "Revolut", startedAt },
    { _id: "a2", refreshId: "a", provider: "Remitly", startedAt },
    { _id: "legacy-1", provider: "Wise", startedAt },
    { _id: "legacy-2", provider: "Wise", startedAt },
  ]);
  assert.deepEqual(
    groups.map(({ refreshId, runs }) => [
      refreshId,
      runs.map((run) => run._id),
    ]),
    [
      ["a", ["a1", "a2"]],
      ["b", ["b1"]],
      [null, ["legacy-1"]],
      [null, ["legacy-2"]],
    ],
  );
});

test("provider durations share a refresh chart point with unfinished providers left empty", () => {
  const startedAt = new Date("2026-12-18T00:00:00Z");
  const completedAt = new Date(startedAt.getTime() + 2000);
  assert.deepEqual(
    providerRunSeries([
      {
        refreshId: "b",
        provider: "Wise",
        startedAt,
        completedAt: null,
        status: "running",
      },
      { refreshId: "a", provider: "Revolut", startedAt, completedAt },
      {
        refreshId: "a",
        provider: "Wise",
        startedAt,
        completedAt: new Date(startedAt.getTime() + 1000),
      },
    ]),
    [
      { runAt: startedAt.toISOString(), Wise: 1000, Revolut: 2000 },
      { runAt: startedAt.toISOString(), Wise: null },
    ],
  );
});

test("derives completed and active provider runtimes from timestamps", () => {
  const startedAt = new Date("2026-12-18T00:00:00Z");
  assert.equal(
    providerRunDurationMs({
      startedAt,
      completedAt: new Date(startedAt.getTime() + 2500),
      status: "success",
    }),
    2500,
  );
  assert.equal(
    providerRunDurationMs(
      { startedAt, completedAt: null, status: "running" },
      startedAt.getTime() + 3000,
    ),
    3000,
  );
});
