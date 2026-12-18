// Run after deploying the provider-run consumers and stopping old workers.
import { MongoClient } from "mongodb";

if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is required");
const client = new MongoClient(process.env.MONGODB_URI, { retryWrites: false });
try {
  await client.connect();
  const db = client.db(process.env.MONGODB_DB || "fxprices_app");
  for (const name of ["quote_jobs", "cron_runs", "quote_metrics"]) {
    await db
      .collection(name)
      .drop()
      .catch((error) => {
        if (error.code !== 26) throw error;
      });
    console.log(`Removed ${name}`);
  }
} finally {
  await client.close();
}
