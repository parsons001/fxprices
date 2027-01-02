import ProviderRunDurationChart from "./provider-run-duration-chart.js";
import {
  groupProviderRuns,
  providerRunDurationMs,
  providerRunProgress,
  providerRunSeries,
} from "../../lib/quotes/cron-run-analytics.js";
import LocalizedDate from "../layout/localized-date.js";
import { Card } from "../ui/card.js";
import ProviderRunActions from "./provider-run-actions.js";
import StartProviderUpdate from "./start-provider-update.js";

function Status({ status }) {
  const styles = {
    queued: "bg-blue-50 text-blue-900",
    running: "bg-blue-50 text-blue-900",
    success: "bg-emerald-50 text-emerald-800",
    partial: "bg-amber-50 text-amber-900",
    failed: "bg-red-50 text-red-900",
  };
  return (
    <span
      className={`rounded-full px-2.5 py-1 text-xs font-medium ${styles[status]}`}
    >
      {status}
    </span>
  );
}

function ProviderRunDetails({ run }) {
  const runtimeMs = providerRunDurationMs(run);
  const progress = providerRunProgress(run);

  return (
    <details open={false} className="rounded-md border p-4">
      <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-3 text-sm">
        <span className="flex items-center gap-3">
          <strong>{run.provider}</strong>
          <Status status={run.status} />
        </span>
        <span className="flex flex-wrap items-center gap-3">
          <span className="text-muted-foreground">
            {progress.completed} / {progress.total} requests · {progress.failed}{" "}
            failed · {run.quotesRetrieved} rates/quotes saved · Runtime{" "}
            {Number.isFinite(runtimeMs)
              ? `${(runtimeMs / 1000).toFixed(1)} seconds`
              : "—"}
          </span>
          <ProviderRunActions
            runId={String(run._id)}
            provider={run.provider}
            status={run.status}
          />
        </span>
      </summary>
      <div className="mt-4 grid gap-3 border-t pt-4 text-sm">
        <p className="text-muted-foreground">
          {run.countries.join(", ")} · Up to {run.requestsPerSecond}{" "}
          requests/second · {progress.succeeded} retrieved · {progress.pending}{" "}
          pending
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted/40">
              <tr>
                {[
                  "Batch",
                  "Status",
                  "Requests",
                  "Retrieved",
                  "Failed",
                  "Failure reasons",
                ].map((label) => (
                  <th key={label} className="px-3 py-2 font-medium">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {run.batches.map((batch, index) => (
                <tr key={index} className="border-t">
                  <td className="px-3 py-2">{index + 1}</td>
                  <td className="px-3 py-2">
                    <Status status={batch.status} />
                  </td>
                  <td className="px-3 py-2">{batch.total}</td>
                  <td className="px-3 py-2">{batch.succeeded}</td>
                  <td className="px-3 py-2">{batch.failed}</td>
                  <td className="px-3 py-2">
                    {batch.failures.length ? (
                      <details>
                        <summary className="cursor-pointer text-red-800">
                          {batch.failures.length} errors
                        </summary>
                        <ul className="mt-2 space-y-2">
                          {batch.failures.map((failure, index) => (
                            <li key={index}>
                              <p>
                                {failure.mode === "mid-market"
                                  ? failure.sourceCurrency && failure.currency
                                    ? `${failure.sourceCurrency} → ${failure.currency}`
                                    : "Rates request"
                                  : `${failure.senderCountry} · ${failure.mode} · ${failure.amount} ${failure.sourceCurrency} → ${failure.currency}`}
                              </p>
                              <p className="text-red-800">{failure.reason}</p>
                            </li>
                          ))}
                        </ul>
                      </details>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!run.batches.length && (
          <p className="text-muted-foreground">No batches completed yet.</p>
        )}
      </div>
    </details>
  );
}

export default function CronRunsAnalytics({ runs }) {
  const groups = groupProviderRuns(runs).sort(
    (a, b) => b.startedAt - a.startedAt,
  );

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold">Provider runs</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Each refresh creates one run per provider. Progress counts
            configured quote requests; saved quotes include all returned plan
            prices.
          </p>
        </div>
        <StartProviderUpdate />
      </div>
      <ProviderRunDurationChart data={providerRunSeries(runs)} />
      {!runs.length && (
        <Card className="p-5">No provider runs recorded yet.</Card>
      )}
      {groups.map((group) => (
        <details
          key={group.key}
          open={group.runs.some((run) =>
            ["queued", "running"].includes(run.status),
          )}
          className="rounded-lg border bg-card p-5"
        >
          <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-3 text-sm">
            <span className="flex items-center gap-3">
              {group.refreshId ? (
                <strong>
                  <LocalizedDate
                    value={group.startedAt.toISOString()}
                    options={{ dateStyle: "medium", timeStyle: "short" }}
                  />
                </strong>
              ) : (
                <strong>Unlinked provider run</strong>
              )}
            </span>
            <span className="flex flex-wrap items-center gap-3">
              {group.runs.map((run) => (
                <span
                  key={String(run._id)}
                  className="inline-flex items-center gap-2"
                >
                  {run.provider}
                  <Status status={run.status} />
                </span>
              ))}
            </span>
          </summary>
          <div className="mt-4 grid gap-3 border-t pt-4">
            {group.runs.map((run) => (
              <ProviderRunDetails key={String(run._id)} run={run} />
            ))}
          </div>
        </details>
      ))}
    </div>
  );
}
