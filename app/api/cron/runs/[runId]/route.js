import { randomUUID } from "node:crypto";
import {
  isCronAuthorized,
  cronJson,
} from "../../../../../lib/api/cron-authorization.js";
import {
  providerRunStore,
  TERMINAL_STATUSES,
} from "../../../../../lib/jobs/provider-run-store.js";
import { enqueueProviderRun } from "../../../../../lib/jobs/quote-queue.js";

export async function GET(request, { params }) {
  if (!isCronAuthorized(request))
    return cronJson({ error: "Unauthorized" }, 401);
  try {
    const { runId } = await params;
    const run = await providerRunStore.run(runId);
    if (!run) return cronJson({ error: "Run not found" }, 404);
    const {
      refreshId,
      provider,
      countries,
      requestsPerSecond,
      status,
      startedAt,
      completedAt,
      quotesRetrieved,
      batches,
    } = run;
    return cronJson({
      runId,
      refreshId,
      provider,
      countries,
      requestsPerSecond,
      status,
      startedAt,
      completedAt,
      quotesRetrieved,
      batches,
    });
  } catch (error) {
    console.error("Provider run status unavailable", error);
    return cronJson({ error: "Run status unavailable" }, 503);
  }
}

export async function POST(request, { params }) {
  if (!isCronAuthorized(request))
    return cronJson({ error: "Unauthorized" }, 401);
  try {
    const { runId } = await params;
    const run = await providerRunStore.run(runId);
    if (!run) return cronJson({ error: "Run not found" }, 404);
    if (TERMINAL_STATUSES.includes(run.status))
      return cronJson({ runId, status: run.status });
    await enqueueProviderRun(run, randomUUID());
    return cronJson(
      { runId, status: "queued", statusUrl: `/api/cron/runs/${runId}` },
      202,
    );
  } catch (error) {
    console.error("Provider run could not be resumed", error);
    return cronJson(
      { error: "Run could not be resumed; retry this request" },
      503,
    );
  }
}
