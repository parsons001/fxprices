// Provider runs from one refresh share a chart point.
export function providerRunSeries(runs) {
  const refreshes = new Map();
  for (const run of [...runs].reverse()) {
    const point = refreshes.get(run.refreshId) ?? {
      runAt: run.startedAt.toISOString(),
    };
    point[run.provider] = Number.isFinite(run.durationMs)
      ? run.durationMs
      : null;
    refreshes.set(run.refreshId, point);
  }
  return [...refreshes.values()];
}
