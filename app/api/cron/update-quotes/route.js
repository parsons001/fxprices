import { getCurrencySettings } from "../../../../lib/config/currencies.js";
import {
  isCronAuthorized,
  cronJson,
} from "../../../../lib/api/cron-authorization.js";
import { quoteJobStore } from "../../../../lib/jobs/quote-job-store.js";
import { enqueueQuoteRun } from "../../../../lib/jobs/quote-queue.js";

export const dynamic = "force-dynamic";
export const maxDuration = 300;
export const runtime = "nodejs";
const UPDATE_COUNTRIES = ["GB", "IE"];

export async function GET(request) {
  if (!isCronAuthorized(request))
    return cronJson({ error: "Unauthorized" }, 401);
  const selectedCountry = new URL(request.url).searchParams.get(
    "senderCountry",
  );
  if (selectedCountry && !UPDATE_COUNTRIES.includes(selectedCountry)) {
    return cronJson(
      { error: "Quote updates are supported only for GB and IE profiles." },
      400,
    );
  }
  let runId;
  try {
    const settings = await getCurrencySettings();
    runId = await quoteJobStore.create(
      selectedCountry ? [selectedCountry] : UPDATE_COUNTRIES,
      settings,
    );
    await enqueueQuoteRun(runId);
    return cronJson(
      { runId, status: "queued", statusUrl: `/api/cron/runs/${runId}` },
      202,
    );
  } catch (error) {
    console.error("Quote refresh could not be queued", error);
    return cronJson(
      {
        error: runId
          ? "Run created, but queue delivery could not be confirmed. POST to statusUrl to resume this run."
          : "Quote refresh could not be created.",
        ...(runId ? { runId, statusUrl: `/api/cron/runs/${runId}` } : {}),
      },
      503,
    );
  }
}
