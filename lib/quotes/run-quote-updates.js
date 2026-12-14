import { updateSend } from "./update-send.js";
import { updateConversion } from "./update-conversion.js";
import { mapConcurrent } from "../utils/map-concurrent.js";
import { buildQuoteMarkets } from "./quote-jobs.js";

const updates = { convert: updateConversion, send: updateSend };

export async function runQuoteUpdates(countries, settings, persist = true) {
  const jobs = buildQuoteMarkets(countries, settings).map(
    ({ context, providers }) =>
      async () => {
        const startedAt = Date.now();
        try {
          const result = await updates[context.mode]({
            ...context,
            providers,
            settings,
            persist,
          });
          return { context, result, durationMs: Date.now() - startedAt };
        } catch (error) {
          return {
            context,
            error: error?.message ?? "Unexpected update failure",
            durationMs: Date.now() - startedAt,
          };
        }
      },
  );
  return mapConcurrent(jobs, 32);
}
