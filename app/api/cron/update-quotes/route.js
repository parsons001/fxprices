import { randomUUID } from "node:crypto";
import { getCurrencySettings } from "../../../../lib/config/currencies.js";
import { SENDER_COUNTRIES } from "../../../../lib/config/sender-countries.js";
import {
  isCronAuthorized,
  cronJson,
} from "../../../../lib/api/cron-authorization.js";
import { providerRunStore } from "../../../../lib/jobs/provider-run-store.js";
import { enqueueProviderRun } from "../../../../lib/jobs/quote-queue.js";
import { PROVIDERS } from "../../../../lib/jobs/quote-plan.js";

export async function GET(request) {
  if (!isCronAuthorized(request))
    return cronJson({ error: "Unauthorized" }, 401);
  try {
    const configuration = await getCurrencySettings();
    const countries = Object.keys(SENDER_COUNTRIES);
    const refreshId = randomUUID();
    const outcomes = await Promise.all(
      PROVIDERS.map(async (provider) => {
        let run;
        try {
          run = await providerRunStore.create(
            provider,
            countries,
            configuration,
            refreshId,
          );
          await enqueueProviderRun(run);
          return {
            provider,
            runId: String(run._id),
            status: run.status,
            statusUrl: `/api/cron/runs/${run._id}`,
          };
        } catch (error) {
          return {
            provider,
            ...(run
              ? {
                  runId: String(run._id),
                  statusUrl: `/api/cron/runs/${run._id}`,
                }
              : {}),
            error: error.message,
          };
        }
      }),
    );
    return cronJson(
      { refreshId, runs: outcomes },
      outcomes.some((outcome) => outcome.error) ? 503 : 202,
    );
  } catch (error) {
    console.error("Provider refresh could not be created", error);
    return cronJson({ error: "Provider refresh could not be created." }, 503);
  }
}
