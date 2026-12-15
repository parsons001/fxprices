import LocalizedDate from "../layout/localized-date.js";
import { Card } from "../ui/card.js";
import ProviderRunDurationChart from "./provider-run-duration-chart.js";
import {
  minutesUntilNextHourlyUpdate,
  providerMetricsAcrossRuns,
  providerRunSeries,
  summarizeCronRuns,
} from "../../lib/quotes/cron-run-analytics.js";

const numberFormat = new Intl.NumberFormat("en-GB");
const queueJobStatusOrder = {
  running: 0,
  retrying: 1,
  queued: 2,
  failed: 3,
  partial: 4,
  succeeded: 5,
};

function formatDuration(durationMs) {
  if (!Number.isFinite(durationMs)) return "—";
  if (durationMs < 1000) return `${Math.round(durationMs)} ms`;
  return `${(durationMs / 1000).toFixed(1)} s`;
}

function Metric({ label, value, items }) {
  return (
    <Card className="p-3">
      <p className="text-sm text-muted-foreground">{label}</p>
      {items ? (
        <div className="mt-1">
          <p className="text-xs text-muted-foreground">{items[0].label}</p>
          <p className="text-2xl font-semibold tabular-nums">
            {items[0].value}
          </p>
          {items.slice(1).map((item) => (
            <p key={item.label} className="mt-1 text-xs text-muted-foreground">
              {item.label}:{" "}
              <span className="font-medium text-foreground">{item.value}</span>
            </p>
          ))}
        </div>
      ) : (
        <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      )}
    </Card>
  );
}

function ProviderMetrics({ runs, title, showErrors = false }) {
  const metrics = providerMetricsAcrossRuns(runs);
  if (!metrics.length) {
    return (
      <section>
        <h4 className="text-sm font-medium">{title}</h4>
        <p className="mt-2 text-sm text-muted-foreground">
          Provider timing data is not available for these runs.
        </p>
      </section>
    );
  }
  return (
    <section>
      <h4 className="text-sm font-medium">{title}</h4>
      <div className="mt-2 overflow-x-auto rounded-md border">
        <table className="w-full text-left text-sm">
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Provider</th>
              <th className="px-3 py-2 font-medium">Requests</th>
              {showErrors && <th className="px-3 py-2 font-medium">Errors</th>}
              <th className="px-3 py-2 font-medium">Total request time</th>
              <th className="px-3 py-2 font-medium">Max request</th>
            </tr>
          </thead>
          <tbody>
            {metrics.map((metric) => (
              <tr key={metric.provider} className="border-t">
                <th scope="row" className="px-3 py-2 font-medium">
                  {metric.provider}
                </th>
                <td className="px-3 py-2 tabular-nums">
                  {numberFormat.format(metric.requests)}
                </td>
                {showErrors && (
                  <td className="px-3 py-2 tabular-nums">
                    {numberFormat.format(metric.errors)}
                  </td>
                )}
                <td className="px-3 py-2 tabular-nums">
                  {metric.requests
                    ? formatDuration(metric.elapsedDurationMs)
                    : "—"}
                </td>
                <td className="px-3 py-2 tabular-nums">
                  {metric.requests ? formatDuration(metric.maxDurationMs) : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function RunStatus({ status }) {
  const styles = {
    queued: "bg-blue-50 text-blue-900",
    running: "bg-blue-50 text-blue-900",
    success: "bg-emerald-50 text-emerald-800",
    partial: "bg-amber-50 text-amber-900",
    failed: "bg-red-50 text-red-900",
  };
  return (
    <span
      className={`rounded-full px-2.5 py-1 text-xs font-medium ${styles[status] ?? "bg-muted text-muted-foreground"}`}
    >
      {status ?? "unknown"}
    </span>
  );
}

function BatchStatus({ status }) {
  const styles = {
    queued: "bg-blue-50 text-blue-900",
    running: "bg-blue-50 text-blue-900",
    retrying: "bg-amber-50 text-amber-900",
    succeeded: "bg-emerald-50 text-emerald-800",
    partial: "bg-amber-50 text-amber-900",
    failed: "bg-red-50 text-red-900",
  };
  return (
    <span
      className={`rounded-full px-2.5 py-1 text-xs font-medium ${styles[status] ?? "bg-muted text-muted-foreground"}`}
    >
      {status}
    </span>
  );
}

function BatchTable({ batches, emptyMessage }) {
  if (!batches.length) {
    return <p className="p-4 text-sm text-muted-foreground">{emptyMessage}</p>;
  }
  const sortedBatches = [...batches].sort(
    (a, b) =>
      (queueJobStatusOrder[a.status] ?? Number.MAX_SAFE_INTEGER) -
      (queueJobStatusOrder[b.status] ?? Number.MAX_SAFE_INTEGER),
  );
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="bg-muted/40 text-xs text-muted-foreground">
          <tr>
            <th className="px-3 py-2 font-medium">Provider</th>
            <th className="px-3 py-2 font-medium">Queue job</th>
            <th className="px-3 py-2 font-medium">Provider jobs</th>
            <th className="px-3 py-2 font-medium">Status</th>
            <th className="px-3 py-2 font-medium">Errors</th>
          </tr>
        </thead>
        <tbody>
          {sortedBatches.map((batch) => (
            <BatchRow
              key={`${batch.runId ?? ""}-${batch.provider}-${batch.senderCountry}-${batch.sourceCurrency}-${batch.currency}`}
              batch={batch}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BatchRow({ batch }) {
  const errors = (batch.run?.failures ?? []).filter(
    (failure) =>
      failure.provider === batch.provider &&
      failure.senderCountry === batch.senderCountry &&
      failure.sourceCurrency === batch.sourceCurrency &&
      failure.currency === batch.currency,
  );
  return (
    <tr className="border-t">
      <th scope="row" className="px-3 py-2 font-medium">
        {batch.provider}
      </th>
      <td className="px-3 py-2">
        {batch.senderCountry ?? "Unknown market"} ·{" "}
        {batch.sourceCurrency && batch.currency
          ? `${batch.sourceCurrency} → ${batch.currency}`
          : "Currency pair unavailable"}
      </td>
      <td className="whitespace-nowrap px-3 py-2 tabular-nums">
        {numberFormat.format(batch.completed)} of{" "}
        {numberFormat.format(batch.total)} finished
        {batch.failed > 0 && (
          <span className="text-muted-foreground">
            {" "}
            · {numberFormat.format(batch.failed)} failed
          </span>
        )}
      </td>
      <td className="px-3 py-2">
        <BatchStatus status={batch.status} />
      </td>
      <td className="px-3 py-2">
        {errors.length ? (
          <details className="min-w-48">
            <summary className="cursor-pointer text-red-800">
              {numberFormat.format(errors.length)}{" "}
              {errors.length === 1 ? "error" : "errors"}
            </summary>
            <ul className="mt-2 space-y-2 text-xs text-red-900">
              {errors.map((error, index) => (
                <li
                  key={`${error.mode}-${error.amount}-${index}`}
                  className="rounded-md bg-red-50 px-3 py-2"
                >
                  <p className="font-medium">
                    {error.mode} · {error.amount} {error.sourceCurrency} →{" "}
                    {error.currency}
                  </p>
                  <p className="mt-1 break-words">{error.message}</p>
                </li>
              ))}
            </ul>
          </details>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </td>
    </tr>
  );
}

function RunDetails({ run }) {
  const active =
    ["queued", "running"].includes(run.status) ||
    (run.batches ?? []).some((batch) =>
      ["queued", "running", "retrying"].includes(batch.status),
    );
  const quotes = Object.values(run.totals?.quotes ?? {}).reduce(
    (total, count) => total + count,
    0,
  );

  return (
    <details
      open={active}
      className="rounded-lg border bg-card px-4 py-3 sm:px-5"
    >
      <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm">
        <span className="flex flex-wrap items-center gap-3">
          <span className="font-medium">
            <LocalizedDate
              value={run.startedAt?.toISOString?.() ?? null}
              options={{ dateStyle: "medium", timeStyle: "short" }}
            />
          </span>
          <RunStatus status={run.status} />
        </span>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span>{formatDuration(run.durationMs)}</span>
          {run.progress ? (
            <span>
              {numberFormat.format(run.progress.completed)} of{" "}
              {numberFormat.format(run.progress.total)} jobs
              {run.progress.pending > 0 &&
                ` · ${numberFormat.format(run.progress.pending)} pending`}
            </span>
          ) : (
            <span>{numberFormat.format(run.totals?.jobs ?? 0)} jobs</span>
          )}
          <span>{numberFormat.format(quotes)} quotes</span>
          <span>{numberFormat.format(run.totals?.failures ?? 0)} failures</span>
        </span>
      </summary>
      <div className="mt-4 grid gap-4 border-t pt-4 text-sm text-muted-foreground">
        {run.settings && (
          <p>
            Configuration: {run.settings.pairCount} currency pairs across{" "}
            {run.settings.amountCount} amounts.
          </p>
        )}
        {run.error && <p className="mt-2 text-red-800">{run.error}</p>}
        <ProviderMetrics runs={[run]} title="Provider summary" showErrors />
        {(run.kind === "queued" || run.batches?.length > 0) && (
          <section className="mt-4">
            <h5 className="text-sm font-medium">Queue jobs</h5>
            <div className="mt-2 overflow-hidden rounded-md border">
              <BatchTable
                batches={(run.batches ?? []).map((batch) => ({
                  ...batch,
                  run,
                }))}
                emptyMessage="No queue jobs have been published for this run."
              />
            </div>
          </section>
        )}
      </div>
    </details>
  );
}

export default function CronRunsAnalytics({ runs }) {
  const overview = summarizeCronRuns(runs);
  const chartData = providerRunSeries(runs);
  const lastRun = runs[0];

  return (
    <div className="mb-8 grid gap-8">
      <section className="grid gap-4" aria-labelledby="cron-overview-title">
        <div>
          <h2 id="cron-overview-title" className="text-lg font-semibold">
            Overview
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Summary of {numberFormat.format(runs.length)} recent runs.
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Metric
            label="Run duration"
            items={[
              {
                label: "Average",
                value:
                  overview.averageDurationMs === null
                    ? "—"
                    : formatDuration(overview.averageDurationMs),
              },
              {
                label: "Last run",
                value:
                  overview.lastDurationMs === null
                    ? "—"
                    : formatDuration(overview.lastDurationMs),
              },
            ]}
          />
          <Metric
            label="Quotes stored"
            items={[
              {
                label: "Average",
                value:
                  overview.averageQuotes === null
                    ? "—"
                    : numberFormat.format(Math.round(overview.averageQuotes)),
              },
              {
                label: "Last run",
                value:
                  overview.lastQuotes === null
                    ? "—"
                    : numberFormat.format(overview.lastQuotes),
              },
            ]}
          />
          <Metric
            label="Provider updates"
            items={[
              {
                label: "Last update",
                value: overview.lastRunAt ? (
                  <span className="inline-flex flex-wrap items-center gap-2 text-base">
                    <LocalizedDate
                      value={overview.lastRunAt}
                      options={{ dateStyle: "medium", timeStyle: "short" }}
                    />
                    {lastRun && <RunStatus status={lastRun.status} />}
                  </span>
                ) : (
                  "—"
                ),
              },
              {
                label: "Next update",
                value: `in ${minutesUntilNextHourlyUpdate()} minutes`,
              },
            ]}
          />
        </div>
      </section>

      <section
        className="grid gap-4"
        aria-labelledby="provider-analytics-title"
      >
        <div>
          <h2 id="provider-analytics-title" className="text-lg font-semibold">
            Per-provider performance
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Request timings for each provider across recorded runs.
          </p>
        </div>
        <ProviderRunDurationChart data={chartData} />
      </section>

      <section
        className="grid gap-4"
        aria-labelledby="recent-provider-updates-title"
      >
        <div>
          <h2
            id="recent-provider-updates-title"
            className="text-lg font-semibold"
          >
            Previous runs
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Active runs are expanded automatically. Select a run to view its
            provider timings, queue job statuses, and errors.
          </p>
        </div>
        {runs.length ? (
          <ul className="grid gap-3">
            {runs.map((run) => (
              <li key={run._id.toString()}>
                <RunDetails run={run} />
              </li>
            ))}
          </ul>
        ) : (
          <Card className="p-5 sm:p-6">
            <p className="text-sm text-muted-foreground">
              No provider update runs have been recorded yet. Analytics will
              appear after the next authorized quote refresh.
            </p>
          </Card>
        )}
      </section>
    </div>
  );
}
