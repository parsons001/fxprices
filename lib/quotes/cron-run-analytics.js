export function groupProviderRuns(runs) {
  const groups = new Map();
  for (const [index, run] of runs.entries()) {
    const key = run.refreshId
      ? `refresh:${run.refreshId}`
      : `run:${String(run._id ?? index)}`;
    const group = groups.get(key) ?? {
      key,
      refreshId: run.refreshId ?? null,
      runs: [],
    };
    group.runs.push(run);
    groups.set(key, group);
  }

  return [...groups.values()].map((group) => ({
    ...group,
    startedAt: group.runs.reduce(
      (latest, run) => (run.startedAt > latest ? run.startedAt : latest),
      group.runs[0].startedAt,
    ),
  }));
}

export function providerRunProgress(run) {
  const progress = run.batches.reduce(
    (total, batch) => ({
      total: total.total + batch.total,
      succeeded: total.succeeded + batch.succeeded,
      failed: total.failed + batch.failed,
    }),
    { total: 0, succeeded: 0, failed: 0 },
  );
  const completed = progress.succeeded + progress.failed;
  return { ...progress, completed, pending: progress.total - completed };
}

export function providerRunDurationMs(run, now = Date.now()) {
  const startedAtMs = new Date(run.startedAt).getTime();
  const completedAtMs = run.completedAt
    ? new Date(run.completedAt).getTime()
    : ["queued", "running"].includes(run.status)
      ? now
      : Number.NaN;
  const durationMs = completedAtMs - startedAtMs;
  return Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : null;
}

// Provider runs from one refresh share a chart point.
export function providerRunSeries(runs) {
  return groupProviderRuns([...runs].reverse()).map(
    ({ runs: refreshRuns, startedAt }) => {
      const point = { runAt: startedAt.toISOString() };
      for (const run of refreshRuns)
        point[run.provider] = run.completedAt
          ? providerRunDurationMs(run)
          : null;
      return point;
    },
  );
}
