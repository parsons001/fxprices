import { providerMetricsFromStats } from "../jobs/quote-jobs.js";
import { getDatabase } from "./mongodb.js";

const COLLECTION = "cron_runs";

export const cronRunStore = {
  async latest(limit = 30) {
    const database = await getDatabase();
    const runs = await database
      .collection(COLLECTION)
      .find({}, { projection: { configuration: 0, completedJobIds: 0 } })
      .sort({ startedAt: -1, _id: -1 })
      .limit(limit)
      .toArray();
    return runs.map(({ providerStats, ...run }) =>
      providerStats
        ? { ...run, providers: providerMetricsFromStats(providerStats) }
        : run,
    );
  },
};
