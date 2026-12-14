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
  const errors = metrics.flatMap((metric) =>
    metric.errorDetails.map(({ run, failure }) => ({
      provider: metric.provider,
      run,
      failure,
    })),
  );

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
      {showErrors && errors.length > 0 && (
        <div className="mt-3">
          <h5 className="text-xs font-medium text-red-800">
            Provider errors ({numberFormat.format(errors.length)})
          </h5>
          <ul className="mt-1 space-y-2 text-xs">
            {errors.slice(0, 10).map(({ provider, run, failure }, index) => (
              <li
                key={`${provider}-${failure.mode}-${failure.currency}-${failure.amount}-${index}`}
                className="rounded-md bg-red-50 px-3 py-2 text-red-900"
              >
                <span className="font-medium">
                  {provider} · {failure.senderCountry} · {failure.mode} ·{" "}
                  {failure.amount} {failure.sourceCurrency} → {failure.currency}
                  {run.startedAt instanceof Date && (
                    <>
                      {" · "}
                      <LocalizedDate
                        value={run.startedAt.toISOString()}
                        options={{ dateStyle: "medium", timeStyle: "short" }}
                      />
                    </>
                  )}
                  :
                </span>{" "}
                {failure.message}
              </li>
            ))}
            {errors.length > 10 && (
              <li className="text-muted-foreground">
                Showing 10 of {numberFormat.format(errors.length)} provider
                errors.
              </li>
            )}
          </ul>
        </div>
      )}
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

function BatchTable({ batches, emptyMessage, showRunDate = false }) {
  if (!batches.length) {
    return <p className="p-4 text-sm text-muted-foreground">{emptyMessage}</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="bg-muted/40 text-xs text-muted-foreground">
          <tr>
            {showRunDate && <th className="px-3 py-2 font-medium">Run</th>}
            <th className="px-3 py-2 font-medium">Provider</th>
            <th className="px-3 py-2 font-medium">Batch</th>
            <th className="px-3 py-2 font-medium">Jobs</th>
            <th className="px-3 py-2 font-medium">Status</th>
          </tr>
        </thead>
        <tbody>
          {batches.map((batch) => (
            <tr
              key={`${batch.runId ?? ""}-${batch.provider}-${batch.senderCountry}-${batch.sourceCurrency}-${batch.currency}`}
              className="border-t"
            >
              {showRunDate && (
                <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">
                  <LocalizedDate
                    value={batch.run?.startedAt?.toISOString?.() ?? null}
                    options={{ dateStyle: "short", timeStyle: "short" }}
                  />
                </td>
              )}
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
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RunDetails({ run, open = false }) {
  return (
    <details open={open} className="px-5 py-4 sm:px-6">
      <summary className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <span className="font-medium">
          <LocalizedDate
            value={run.startedAt?.toISOString?.() ?? null}
            options={{ dateStyle: "medium", timeStyle: "short" }}
          />
        </span>
        <span className="flex flex-wrap items-center gap-3 text-muted-foreground">
          <span>{formatDuration(run.durationMs)}</span>
          <RunStatus status={run.status} />
        </span>
      </summary>
      <p className="mt-2 text-xs text-muted-foreground">
        {numberFormat.format(run.totals?.jobs ?? 0)} jobs ·{" "}
        {numberFormat.format(
          Object.values(run.totals?.quotes ?? {}).reduce(
            (total, count) => total + count,
            0,
          ),
        )}{" "}
        quotes · {numberFormat.format(run.totals?.failures ?? 0)} failures
      </p>
      {run.progress && (
        <p className="mt-2 text-xs text-muted-foreground">
          Provider jobs: {run.progress.completed} of {run.progress.total}{" "}
          finished · {run.progress.failed} failed · {run.progress.pending}{" "}
          remaining
        </p>
      )}
      <div className="mt-3 text-sm text-muted-foreground">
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
            <h5 className="text-sm font-medium">Provider batches</h5>
            <div className="mt-2 rounded-md border">
              <BatchTable
                batches={run.batches ?? []}
                emptyMessage="No provider batches have been published for this run."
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
  const activeBatches = runs.flatMap((run) =>
    (run.batches ?? [])
      .filter((batch) =>
        ["queued", "running", "retrying"].includes(batch.status),
      )
      .map((batch) => ({ ...batch, run })),
  );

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

      <section className="grid gap-3" aria-labelledby="running-batches-title">
        <div>
          <h2 id="running-batches-title" className="text-lg font-semibold">
            Running batches
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Provider batches that still have queued, running, or retrying jobs.
          </p>
        </div>
        <Card className="overflow-hidden">
          <BatchTable
            batches={activeBatches}
            showRunDate
            emptyMessage="There are no active provider batches."
          />
        </Card>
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
        <Card className="p-5 sm:p-6">
          <ProviderMetrics
            runs={runs.slice(0, 1)}
            title="Provider request summary — latest run"
          />
          <p className="mt-2 text-xs text-muted-foreground">
            Total request time is the elapsed time from each provider’s first
            API request starting to its last API request finishing in the latest
            cron run.
          </p>
        </Card>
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
            Expand a run for provider timings, outcomes, and errors.
          </p>
        </div>
        {runs.length ? (
          <Card className="overflow-hidden">
            <ul className="divide-y">
              {runs.map((run) => (
                <li key={run._id.toString()}>
                  <RunDetails run={run} />
                </li>
              ))}
            </ul>
          </Card>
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
