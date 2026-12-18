import { getDatabase } from "./mongodb.js";

const pendingInitializations = (globalThis.fxPendingCountInitializations ??=
  new Map());
const METRICS_COLLECTION = "quote_metrics";

async function initializeCount(collectionName, db) {
  const metrics = db.collection(METRICS_COLLECTION);
  const metricId = `${collectionName}:dataPoints`;
  const metric = await metrics.findOne({ _id: metricId });
  if (metric) return;

  const snapshots = await db
    .collection(collectionName)
    .aggregate(
      [
        { $match: { countedOnRun: { $ne: true } } },
        {
          $group: {
            _id: null,
            dataPoints: { $sum: { $size: { $ifNull: ["$quotes", []] } } },
          },
        },
      ],
      { maxTimeMS: 3000 },
    )
    .toArray();
  await metrics.updateOne(
    { _id: metricId },
    { $setOnInsert: { dataPoints: snapshots[0]?.dataPoints ?? 0 } },
    { upsert: true },
  );
}

export async function initializeQuoteDataPoints(collectionName) {
  const db = await getDatabase();
  if (!pendingInitializations.has(collectionName)) {
    const pending = initializeCount(collectionName, db).finally(() => {
      pendingInitializations.delete(collectionName);
    });
    pendingInitializations.set(collectionName, pending);
  }
  await pendingInitializations.get(collectionName);
}

export async function readQuoteDataPoints(collectionName) {
  const db = await getDatabase();
  const metric = await db.collection(METRICS_COLLECTION).findOne({
    _id: `${collectionName}:dataPoints`,
  });
  const [queued] = await db
    .collection("cron_runs")
    .aggregate([
      { $match: { [`storedQuotes.${collectionName}`]: { $exists: true } } },
      {
        $group: {
          _id: null,
          dataPoints: { $sum: `$storedQuotes.${collectionName}` },
        },
      },
    ])
    .toArray();
  if (!metric && !queued) return null;
  return (metric?.dataPoints ?? 0) + (queued?.dataPoints ?? 0);
}
