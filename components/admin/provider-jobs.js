import Link from "next/link";
import LocalizedDate from "../layout/localized-date.js";
import { Card } from "../ui/card.js";
import { PROVIDERS } from "../../lib/quotes/quote-jobs.js";

const labels = {
  queued: "Queued",
  running: "In progress",
  retrying: "Retrying",
  succeeded: "Completed",
  failed: "Failed",
};
const styles = {
  succeeded: "bg-emerald-50 text-emerald-800",
  failed: "bg-red-50 text-red-900",
  retrying: "bg-amber-50 text-amber-900",
};

function DateValue({ value }) {
  return value ? (
    <LocalizedDate
      value={new Date(value).toISOString()}
      options={{ dateStyle: "short", timeStyle: "medium" }}
    />
  ) : (
    "—"
  );
}

function pageLink(filters, key, page) {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries({ ...filters, [key]: page })) {
    if (value) params.set(name, String(value));
  }
  return `/admin/cron-runs?${params}#${key === "activePage" ? "active-jobs" : "completed-jobs"}`;
}

function JobSection({ title, section, pageKey, filters, id }) {
  return (
    <section id={id} className="grid gap-3">
      <h2 className="text-lg font-semibold">
        {title}{" "}
        <span className="text-sm font-normal text-muted-foreground">
          ({section.total})
        </span>
      </h2>
      <Card className="overflow-hidden">
        {section.jobs.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-muted/40 text-muted-foreground">
                <tr>
                  {[
                    "Provider / market",
                    "Status",
                    "Attempts",
                    "Quotes saved",
                    "Created / started",
                    "Finished / retry",
                    "Details",
                  ].map((label) => (
                    <th key={label} className="px-4 py-3 font-medium">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y">
                {section.jobs.map((job) => (
                  <tr key={job._id} className="align-top">
                    <td className="px-4 py-3">
                      <p className="font-medium">{job.provider}</p>
                      <p>
                        {job.context.senderCountry} · {job.context.mode}
                      </p>
                      <p className="whitespace-nowrap">
                        {job.context.amount} {job.context.sourceCurrency} →{" "}
                        {job.context.currency}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-block whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium ${styles[job.status] ?? "bg-blue-50 text-blue-900"}`}
                      >
                        {labels[job.status] ?? job.status}
                      </span>
                      {job.status === "running" &&
                        job.leaseUntil < new Date() && (
                          <p className="mt-1 text-xs text-amber-800">
                            Worker interrupted; awaiting redelivery
                          </p>
                        )}
                    </td>
                    <td className="px-4 py-3 tabular-nums">{job.attempts}</td>
                    <td className="px-4 py-3 tabular-nums">
                      {job.quoteCount ?? "—"}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <DateValue value={job.createdAt} />
                      <p className="mt-1 text-xs text-muted-foreground">
                        Started: <DateValue value={job.startedAt} />
                      </p>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <DateValue value={job.completedAt ?? job.retryAt} />
                      {job.retryAt && (
                        <p className="text-xs text-muted-foreground">
                          Next retry
                        </p>
                      )}
                    </td>
                    <td className="min-w-56 max-w-md px-4 py-3">
                      {(job.error || job.lastError) && (
                        <p className="mb-2 break-words text-xs">
                          {job.status === "succeeded" ? "Previous retry: " : ""}
                          {job.error ?? job.lastError}
                        </p>
                      )}
                      <details className="text-xs text-muted-foreground">
                        <summary className="cursor-pointer">
                          Job details
                        </summary>
                        <p className="mt-1 break-all">Job: {String(job._id)}</p>
                        <Link
                          className="mt-1 block underline"
                          href={pageLink({ runId: job.runId }, "activePage", 1)}
                        >
                          View jobs from this run
                        </Link>
                      </details>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="p-5 text-sm text-muted-foreground">
            No {id === "active-jobs" ? "active" : "completed"} jobs match these
            filters.
          </p>
        )}
        {section.pages > 1 && (
          <nav
            aria-label={`${title} pages`}
            className="flex items-center justify-between border-t px-4 py-3 text-sm"
          >
            {section.page > 1 ? (
              <Link
                className="underline"
                href={pageLink(filters, pageKey, section.page - 1)}
              >
                Previous
              </Link>
            ) : (
              <span />
            )}
            <span>
              Page {section.page} of {section.pages}
            </span>
            {section.page < section.pages ? (
              <Link
                className="underline"
                href={pageLink(filters, pageKey, section.page + 1)}
              >
                Next
              </Link>
            ) : (
              <span />
            )}
          </nav>
        )}
      </Card>
    </section>
  );
}

export default function ProviderJobs({ jobs, filters }) {
  return (
    <div className="mb-8 grid gap-6">
      <div>
        <h2 className="text-xl font-semibold">Provider jobs</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Each provider request runs and saves independently. This view
          refreshes every ten seconds.
        </p>
      </div>
      <form
        method="get"
        action="/admin/cron-runs"
        className="flex flex-wrap items-end gap-3"
      >
        <label className="grid gap-1 text-sm">
          Provider
          <select
            name="provider"
            defaultValue={filters.provider ?? ""}
            className="rounded border bg-background px-3 py-2"
          >
            <option value="">All providers</option>
            {PROVIDERS.map((provider) => (
              <option key={provider}>{provider}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          Run ID
          <input
            name="runId"
            defaultValue={filters.runId ?? ""}
            className="rounded border bg-background px-3 py-2"
            placeholder="All runs"
          />
        </label>
        <button
          className="rounded bg-primary px-4 py-2 text-sm text-primary-foreground"
          type="submit"
        >
          Filter jobs
        </button>
        {(filters.provider || filters.runId) && (
          <Link className="px-2 py-2 text-sm underline" href="/admin/cron-runs">
            Clear filters
          </Link>
        )}
      </form>
      <JobSection
        title="In progress and queued"
        section={jobs.active}
        pageKey="activePage"
        filters={filters}
        id="active-jobs"
      />
      <JobSection
        title="Recently completed"
        section={jobs.completed}
        pageKey="completedPage"
        filters={filters}
        id="completed-jobs"
      />
    </div>
  );
}
