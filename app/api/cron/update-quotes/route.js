import {
  isCronAuthorized,
  cronJson,
} from "../../../../lib/api/cron-authorization.js";
import { startProviderRefresh } from "../../../../lib/jobs/start-provider-refresh.js";

export async function GET(request) {
  if (!isCronAuthorized(request))
    return cronJson({ error: "Unauthorized" }, 401);
  try {
    const result = await startProviderRefresh();
    return cronJson(
      result,
      result.runs.some((outcome) => outcome.error) ? 503 : 202,
    );
  } catch (error) {
    console.error("Provider refresh could not be created", error);
    return cronJson({ error: "Provider refresh could not be created." }, 503);
  }
}
