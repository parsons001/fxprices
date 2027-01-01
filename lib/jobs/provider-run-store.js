import { ObjectId } from "mongodb";
import { getDatabase } from "../db/mongodb.js";
import { PROVIDERS, providerRequests } from "./quote-plan.js";

export const RUN_COLLECTION = "provider_runs";
export const TERMINAL_STATUSES = ["success", "partial", "failed"];

export function providerBatchSize(requestsPerSecond) {
  if (!Number.isFinite(requestsPerSecond) || requestsPerSecond <= 0)
    throw new Error("Provider requests per second must be positive");
  return Math.max(1, Math.floor(requestsPerSecond));
}

export function providerBatches(total, requestsPerSecond) {
  const batchSize = providerBatchSize(requestsPerSecond);
  const batches = [];
  for (let start = 0; start < total; start += batchSize) {
    batches.push({
      total: Math.min(batchSize, total - start),
      succeeded: 0,
      failed: 0,
      status: "queued",
      failures: [],
    });
  }
  return batches;
}

export function createProviderRunStore(database = getDatabase) {
  const runs = async () => (await database()).collection(RUN_COLLECTION);
  return {
    async create(
      provider,
      countries,
      configuration,
      refreshId,
      scheduleExecutionId,
    ) {
      const requests = providerRequests(provider, countries, configuration);
      const requestsPerSecond =
        configuration.providerRequestsPerSecond?.[provider] ?? 10;
      const batches = providerBatches(requests.length, requestsPerSecond);
      const startedAt = new Date();
      const run = {
        _id: new ObjectId(),
        refreshId,
        provider,
        ...(scheduleExecutionId === undefined ? {} : { scheduleExecutionId }),
        countries,
        configuration,
        requestsPerSecond,
        status: requests.length ? "queued" : "success",
        startedAt,
        completedAt: requests.length ? null : startedAt,
        quotesRetrieved: 0,
        batches,
      };
      await (await runs()).insertOne(run);
      return run;
    },
    async run(runId) {
      if (!/^[a-f\d]{24}$/i.test(runId ?? "")) return null;
      return (await runs()).findOne({ _id: new ObjectId(runId) });
    },
    async history(limit = 20) {
      const collection = await runs();
      // Select whole refreshes before loading their provider runs.
      const groups = await collection
        .aggregate([
          {
            $group: {
              _id: { $cond: ["$refreshId", "$refreshId", "$_id"] },
              startedAt: { $max: "$startedAt" },
            },
          },
          { $sort: { startedAt: -1, _id: -1 } },
          { $limit: limit },
        ])
        .toArray();
      if (!groups.length) return [];
      const records = await collection
        .find(
          {
            $or: [
              {
                refreshId: {
                  $in: groups
                    .map((group) => group._id)
                    .filter((id) => typeof id === "string"),
                },
              },
              {
                _id: {
                  $in: groups
                    .map((group) => group._id)
                    .filter((id) => id instanceof ObjectId),
                },
              },
            ],
          },
          {
            projection: {
              refreshId: 1,
              scheduleExecutionId: 1,
              provider: 1,
              countries: 1,
              requestsPerSecond: 1,
              status: 1,
              startedAt: 1,
              completedAt: 1,
              quotesRetrieved: 1,
              batches: 1,
            },
          },
        )
        .sort({ startedAt: -1, _id: -1 })
        .toArray();
      return records;
    },
    async latestByProvider() {
      const collection = await runs();
      const latest = await Promise.all(
        PROVIDERS.map((provider) =>
          collection.findOne(
            { provider },
            {
              projection: { _id: 0, quotesRetrieved: 1 },
              sort: { startedAt: -1, _id: -1 },
            },
          ),
        ),
      );
      return latest.filter(Boolean);
    },
    async delete(runId) {
      if (!/^[a-f\d]{24}$/i.test(runId ?? "")) return "not-found";
      const db = await database();
      const collection = db.collection(RUN_COLLECTION);
      const run = await collection.findOne({ _id: new ObjectId(runId) });
      if (!run) return "not-found";
      if (!TERMINAL_STATUSES.includes(run.status)) return "active";

      for (const name of [
        "conversion_snapshots",
        "send_snapshots",
        "spend_snapshots",
      ]) {
        await db
          .collection(name)
          .deleteMany({ providerRunId: String(run._id) });
      }
      const result = await collection.deleteOne({
        _id: run._id,
        status: { $in: TERMINAL_STATUSES },
      });
      if (!result.deletedCount)
        throw new Error("Provider run could not be deleted");
      return "deleted";
    },
    async update(run, values) {
      const result = await (
        await runs()
      ).updateOne({ _id: run._id, provider: run.provider }, { $set: values });
      if (!result.matchedCount) throw new Error("Provider run not found");
    },
  };
}

export const providerRunStore = createProviderRunStore();
