import { randomUUID } from "node:crypto";
import { getCurrencySettings } from "../config/currencies.js";
import { SENDER_COUNTRIES } from "../config/sender-countries.js";
import { providerRunStore } from "./provider-run-store.js";
import { enqueueProviderRun } from "./quote-queue.js";

const REFRESH_PROVIDERS = ["Wise", "Revolut", "Remitly", "LemFi"];

export async function startProviderRefresh({ executionId } = {}) {
  const configuration = await getCurrencySettings();
  const countries = Object.keys(SENDER_COUNTRIES);
  const refreshId = randomUUID();
  const runs = await Promise.all(
    REFRESH_PROVIDERS.map(async (provider) => {
      let run;
      try {
        run = await providerRunStore.create(
          provider,
          countries,
          configuration,
          refreshId,
          executionId,
        );
        await enqueueProviderRun(run);
        return { provider, runId: String(run._id), status: run.status };
      } catch (error) {
        return {
          provider,
          ...(run ? { runId: String(run._id) } : {}),
          error: error?.message || String(error) || "Unknown error",
        };
      }
    }),
  );
  return { refreshId, runs };
}
