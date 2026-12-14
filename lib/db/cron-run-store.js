import { providerMetricsFromStats } from "../quotes/quote-jobs.js";
import { getDatabase } from "./mongodb.js";

const COLLECTION = "cron_runs";

export const cronRunStore = {
  async save(run) {
    const database = await getDatabase();
    const { jobs, ...record } = run;
    const result = await database.collection(COLLECTION).insertOne(record);
    return result.insertedId.toString();
  },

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
