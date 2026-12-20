import { withApiAdminSession } from "../../../../lib/api/session.js";
import { validateJsonRequest } from "../../../../lib/api/request-origin.js";
import { startProviderRefresh } from "../../../../lib/jobs/start-provider-refresh.js";

export const POST = withApiAdminSession(async function POST(request) {
  const invalidRequest = validateJsonRequest(request);
  if (invalidRequest) return invalidRequest;
  try {
    const result = await startProviderRefresh();
    return Response.json(result, {
      status: result.runs.some((run) => run.error) ? 503 : 202,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("Provider refresh could not be created", error);
    return Response.json(
      { error: "Provider refresh could not be created." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
});
