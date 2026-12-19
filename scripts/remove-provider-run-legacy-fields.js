import { MongoClient } from "mongodb";

if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is required");
const client = new MongoClient(process.env.MONGODB_URI, { retryWrites: false });
try {
  await client.connect();
  const db = client.db(process.env.MONGODB_DB || "fxprices_app");
  const runs = db.collection("provider_runs");
  const result = await runs.updateMany(
    {},
    {
      $unset: {
        durationMs: "",
        maxConcurrentRequests: "",
        nextIndex: "",
        reason: "",
      },
    },
  );
  const remaining = await runs.countDocuments({
    $or: [
      { durationMs: { $exists: true } },
      { maxConcurrentRequests: { $exists: true } },
      { nextIndex: { $exists: true } },
      { reason: { $exists: true } },
    ],
  });
  if (remaining)
    throw new Error(
      `${remaining} provider runs still contain legacy top-level fields.`,
    );
  console.log(
    `Removed legacy top-level fields from ${result.modifiedCount} provider runs.`,
  );
} finally {
  await client.close();
}
