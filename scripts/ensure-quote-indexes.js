import { MongoClient } from "mongodb";

if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is required");
const client = new MongoClient(process.env.MONGODB_URI, { retryWrites: false });
try {
  await client.connect();
  const db = client.db(process.env.MONGODB_DB || "fxprices_app");
  for (const name of ["conversion_snapshots", "send_snapshots"]) {
    await db.collection(name).createIndex({
      senderCountry: 1,
      sourceCurrency: 1,
      currency: 1,
      amount: 1,
      provider: 1,
      fetchedAt: -1,
      _id: -1,
    });
    await db
      .collection(name)
      .createIndex({ senderCountry: 1, sourceCurrency: 1, fetchedAt: -1 });
  }
  await db.collection("provider_runs").createIndex({ startedAt: -1 });
  await db
    .collection("provider_runs")
    .createIndex(
      { provider: 1 },
      { unique: true, partialFilterExpression: { status: "running" } },
    );
  await db
    .collection("provider_runs")
    .createIndex({ provider: 1, throttleUpdatedAt: -1 });
  console.log("Quote indexes are ready");
} finally {
  await client.close();
}
