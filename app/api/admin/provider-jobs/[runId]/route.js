import { randomUUID } from "node:crypto";
import { withApiAdminSession } from "../../../../../lib/api/session.js";
import { validateJsonRequest } from "../../../../../lib/api/request-origin.js";
import {
  providerRunStore,
  TERMINAL_STATUSES,
} from "../../../../../lib/jobs/provider-run-store.js";
import { enqueueProviderRun } from "../../../../../lib/jobs/quote-queue.js";

function json(body, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export const GET = withApiAdminSession(async function GET(
  _request,
  _session,
  { params },
) {
  try {
    const { runId } = await params;
    const run = await providerRunStore.run(runId);
    if (!run) return json({ error: "Run not found" }, 404);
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
    return json({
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
    return json({ error: "Run status unavailable" }, 503);
  }
});

export const POST = withApiAdminSession(async function POST(
  request,
  _session,
  { params },
) {
  const invalidRequest = validateJsonRequest(request);
  if (invalidRequest) return invalidRequest;
  try {
    const { runId } = await params;
    const run = await providerRunStore.run(runId);
    if (!run) return json({ error: "Run not found" }, 404);
    if (TERMINAL_STATUSES.includes(run.status))
      return json({ runId, status: run.status });
    await enqueueProviderRun(run, randomUUID());
    return json(
      {
        runId,
        status: "queued",
        statusUrl: `/api/admin/provider-jobs/${runId}`,
      },
      202,
    );
  } catch (error) {
    console.error("Provider run could not be resumed", error);
    return json({ error: "Run could not be resumed; retry this request" }, 503);
  }
});

export const DELETE = withApiAdminSession(async function DELETE(
  request,
  _session,
  { params },
) {
  const invalidRequest = validateJsonRequest(request);
  if (invalidRequest) return invalidRequest;
  try {
    const { runId } = await params;
    const result = await providerRunStore.delete(runId);
    if (result === "not-found")
      return json({ error: "Provider run not found." }, 404);
    if (result === "active")
      return json(
        { error: "Queued or running provider runs cannot be deleted." },
        409,
      );
    if (result !== "deleted")
      throw new Error("Unexpected provider run deletion result");
    return json({ success: true });
  } catch (error) {
    console.error("Provider run deletion failed", error);
    return json(
      {
        error:
          "The run could not be deleted. Some quotes may have been deleted; please retry.",
      },
      500,
    );
  }
});
