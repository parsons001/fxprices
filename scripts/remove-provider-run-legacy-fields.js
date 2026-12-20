import { MongoClient } from "mongodb";

if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is required");
const client = new MongoClient(process.env.MONGODB_URI, { retryWrites: false });
try {
  await client.connect();
  const db = client.db(process.env.MONGODB_DB || "fxprices_app");
  const runs = db.collection("provider_runs");
  const active = await runs.countDocuments({
    status: { $in: ["queued", "running"] },
  });
  if (active)
    throw new Error(`Cannot migrate while ${active} provider runs are active.`);

  const result = await runs.updateMany({}, [
    {
      $set: {
        batches: {
          $map: {
            input: { $ifNull: ["$batches", []] },
            as: "batch",
            in: {
              total: "$$batch.total",
              succeeded: "$$batch.succeeded",
              failed: "$$batch.failed",
              status: "$$batch.status",
              failures: "$$batch.failures",
            },
          },
        },
      },
    },
    {
      $project: {
        refreshId: 1,
        scheduleExecutionId: 1,
        provider: 1,
        countries: 1,
        configuration: 1,
        requestsPerSecond: 1,
        status: 1,
        startedAt: 1,
        completedAt: 1,
        quotesRetrieved: 1,
        batches: 1,
      },
    },
  ]);
  const indexes = await runs.indexes();
  for (const name of ["provider_1", "provider_1_throttleUpdatedAt_-1"]) {
    if (indexes.some((index) => index.name === name))
      await runs.dropIndex(name);
  }
  console.log(`Simplified ${result.modifiedCount} provider runs.`);
} finally {
  await client.close();
}
