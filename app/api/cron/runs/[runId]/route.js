import { randomUUID } from "node:crypto";
import {
  isCronAuthorized,
  cronJson,
} from "../../../../../lib/api/cron-authorization.js";
import { quoteJobStore } from "../../../../../lib/db/quote-job-store.js";
import { enqueueQuoteRun } from "../../../../../lib/quotes/quote-queue.js";
import { providerMetricsFromStats } from "../../../../../lib/quotes/quote-jobs.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(request, { params }) {
  if (!isCronAuthorized(request))
    return cronJson({ error: "Unauthorized" }, 401);
  try {
    const { runId } = await params;
    const run = await quoteJobStore.run(runId);
    if (!run) return cronJson({ error: "Run not found" }, 404);
    const { configuration, providerStats, completedJobIds, _id, ...record } =
      run;
    return cronJson({
      runId,
      ...record,
      providers: providerMetricsFromStats(providerStats),
    });
  } catch (error) {
    console.error("Quote run status unavailable", error);
    return cronJson({ error: "Run status unavailable" }, 503);
  }
}

// Recover pending jobs after publishing failures or queue retention expiry.
export async function POST(request, { params }) {
  if (!isCronAuthorized(request))
    return cronJson({ error: "Unauthorized" }, 401);
  try {
    const { runId } = await params;
    const run = await quoteJobStore.run(runId);
    if (!run) return cronJson({ error: "Run not found" }, 404);
    if (
      !run.progress.pending &&
      !(await quoteJobStore.pendingJobs(runId)).length
    )
      return cronJson({ runId, status: run.status });
    await enqueueQuoteRun(runId, randomUUID());
    return cronJson(
      { runId, status: "queued", statusUrl: `/api/cron/runs/${runId}` },
      202,
    );
  } catch (error) {
    console.error("Quote run could not be resumed", error);
    return cronJson(
      { error: "Run could not be resumed; retry this request" },
      503,
    );
  }
}
