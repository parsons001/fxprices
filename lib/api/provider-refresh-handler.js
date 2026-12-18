import { randomUUID } from "node:crypto";
import { getCurrencySettings } from "../config/currencies.js";
import { isCronAuthorized, cronJson } from "./cron-authorization.js";
import { providerRunStore } from "../jobs/provider-run-store.js";
import { enqueueProviderRun } from "../jobs/quote-queue.js";
import { PROVIDERS } from "../jobs/quote-plan.js";
const UPDATE_COUNTRIES = ["GB", "IE"];

export function createRefreshHandler({
  settingsProvider = getCurrencySettings,
  store = providerRunStore,
  enqueue = enqueueProviderRun,
} = {}) {
  return async function GET(request) {
    if (!isCronAuthorized(request))
      return cronJson({ error: "Unauthorized" }, 401);
    const selectedCountry = new URL(request.url).searchParams.get(
      "senderCountry",
    );
    if (selectedCountry && !UPDATE_COUNTRIES.includes(selectedCountry))
      return cronJson(
        { error: "Quote updates are supported only for GB and IE profiles." },
        400,
      );
    try {
      const configuration = await settingsProvider();
      const countries = selectedCountry ? [selectedCountry] : UPDATE_COUNTRIES;
      const refreshId = randomUUID();
      const outcomes = await Promise.all(
        PROVIDERS.map(async (provider) => {
          let run;
          try {
            run = await store.create(
              provider,
              countries,
              configuration,
              refreshId,
            );
            await enqueue(run);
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
  };
}
