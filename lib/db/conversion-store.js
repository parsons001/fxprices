import { providerSnapshotViews } from "../quotes/provider-snapshots.js";
import { getDatabase } from "./mongodb.js";
import { serializeProviderQuotes } from "../quotes/quote-schema.js";
import { createWriteQueue } from "./write-queue.js";
import { senderConfig } from "../config/sender-countries.js";

const queueWrite = (globalThis.fxQuoteWriteQueue ??= createWriteQueue(5));
const dataPointCountInitializations =
  (globalThis.fxDataPointCountInitializations ??= new Map());
const METRICS_COLLECTION = "quote_metrics";
const LATEST_WINDOW_MS = 6 * 60 * 60 * 1000;

function marketMatch(senderCountry, sourceCurrency) {
  return { senderCountry, sourceCurrency };
}

function serializeSnapshot({ _id, fetchedAt, ...document }) {
  return {
    ...document,
    id: _id.toString(),
    fetchedAt: fetchedAt.toISOString(),
  };
}

export function conversionDocument(result) {
  const midMarketRate =
    result.quotes.find((quote) => quote.provider === "Wise")?.rate ?? null;
  const { quotes, quoteEstimates } = serializeProviderQuotes(result.quotes);
  return {
    schemaVersion: 2,
    ...(result.recipientCountry
      ? { recipientCountry: result.recipientCountry }
      : {}),
    senderCountry: result.senderCountry ?? "GB",
    sourceCurrency: result.sourceCurrency ?? "GBP",
    currency: result.currency,
    amount: result.amount,
    fetchedAt: new Date(result.fetchedAt),
    midMarketRate,
    quotes,
    quoteEstimates,
    errors: result.errors,
  };
}

async function initializeDataPointCount(collectionName, db) {
  const metrics = db.collection(METRICS_COLLECTION);
  const metricId = `${collectionName}:dataPoints`;
  const cached = await metrics.findOne({ _id: metricId });
  if (cached) return cached.dataPoints;

  const snapshots = await db
    .collection(collectionName)
    .aggregate(
      [
        { $match: { countedOnRun: { $ne: true } } },
        {
          $group: {
            _id: null,
            dataPoints: {
              $sum: { $size: { $ifNull: ["$quotes", []] } },
            },
          },
        },
      ],
      { maxTimeMS: 3000 },
    )
    .toArray();
  await metrics.updateOne(
    { _id: metricId },
    {
      $setOnInsert: {
        dataPoints: snapshots[0]?.dataPoints ?? 0,
      },
    },
    { upsert: true },
  );
  const initialized = await metrics.findOne({ _id: metricId });
  return initialized.dataPoints;
}

async function getAllTimeDataPoints(collectionName, db) {
  if (!dataPointCountInitializations.has(collectionName)) {
    const initialization = initializeDataPointCount(collectionName, db).catch(
      (error) => {
        dataPointCountInitializations.delete(collectionName);
        throw error;
      },
    );
    dataPointCountInitializations.set(collectionName, initialization);
  }
  return dataPointCountInitializations.get(collectionName);
}

async function readDataPointCount(collectionName, db) {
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

export function createQuoteStore(collectionName) {
  return {
    async allTimeDataPoints() {
      const db = await getDatabase();
      await getAllTimeDataPoints(collectionName, db);
      // Cron writes may update the persisted counter from another process.
      return (await readDataPointCount(collectionName, db)) ?? 0;
    },
    async cachedAllTimeDataPoints() {
      const db = await getDatabase();
      return readDataPointCount(collectionName, db);
    },
    async latest({
      senderCountry = "GB",
      sourceCurrency = senderConfig(senderCountry).currency,
      markets,
    } = {}) {
      const db = await getDatabase();
      const collection = db.collection(collectionName);
      if (Array.isArray(markets)) {
        const providers =
          collectionName === "send_snapshots"
            ? ["Wise", "Revolut", "Remitly"]
            : ["Wise", "Revolut"];
        if (!markets.length) return [];

        const marketKeys = new Set(
          markets.map(({ currency, amount }) =>
            JSON.stringify([currency, amount]),
          ),
        );
        const marketCurrencies = [
          ...new Set(markets.map(({ currency }) => currency)),
        ];
        const marketAmounts = [...new Set(markets.map(({ amount }) => amount))];
        const recentSnapshots = await collection
          .find({
            ...marketMatch(senderCountry, sourceCurrency),
            currency: { $in: marketCurrencies },
            amount: { $in: marketAmounts },
            provider: { $in: providers },
            fetchedAt: { $gte: new Date(Date.now() - LATEST_WINDOW_MS) },
          })
          .sort({ fetchedAt: -1, _id: -1 })
          .toArray();
        const latestByMarketProvider = new Map();
        for (const snapshot of recentSnapshots) {
          if (
            !marketKeys.has(
              JSON.stringify([snapshot.currency, snapshot.amount]),
            )
          )
            continue;
          const key = JSON.stringify([
            snapshot.currency,
            snapshot.amount,
            snapshot.provider,
          ]);
          if (!latestByMarketProvider.has(key))
            latestByMarketProvider.set(key, snapshot);
        }

        const missing = markets.flatMap(({ currency, amount }) =>
          providers
            .filter(
              (provider) =>
                !latestByMarketProvider.has(
                  JSON.stringify([currency, amount, provider]),
                ),
            )
            .map((provider) =>
              collection.findOne(
                {
                  ...marketMatch(senderCountry, sourceCurrency),
                  currency,
                  amount,
                  provider,
                },
                { sort: { fetchedAt: -1, _id: -1 } },
              ),
            ),
        );
        const snapshots = [
          ...latestByMarketProvider.values(),
          ...(await Promise.all(missing)).filter(Boolean),
        ];
        return providerSnapshotViews(snapshots.filter(Boolean))
          .sort(
            (a, b) =>
              a.currency.localeCompare(b.currency) || a.amount - b.amount,
          )
          .map(serializeSnapshot);
      }

      const documents = await collection
        .aggregate([
          {
            $match: marketMatch(senderCountry, sourceCurrency),
          },
          {
            $sort: {
              sourceCurrency: 1,
              currency: 1,
              amount: 1,
              fetchedAt: -1,
              _id: -1,
            },
          },
          {
            $group: {
              _id: {
                sourceCurrency: "$sourceCurrency",
                currency: "$currency",
                amount: "$amount",
                provider: "$provider",
              },
              snapshot: { $first: "$$ROOT" },
            },
          },
          { $replaceRoot: { newRoot: "$snapshot" } },
          { $sort: { currency: 1, amount: 1 } },
        ])
        .toArray();
      return providerSnapshotViews(documents).map(serializeSnapshot);
    },
    async nearestSnapshot({
      target,
      senderCountry = "GB",
      sourceCurrency = senderConfig(senderCountry).currency,
    }) {
      const db = await getDatabase();
      const targetDate = new Date(target);
      const windowStart = new Date(targetDate.getTime() - 60 * 60 * 1000);
      const windowEnd = new Date(targetDate.getTime() + 60 * 60 * 1000);
      const documents = await db
        .collection(collectionName)
        .aggregate([
          {
            $match: {
              $and: [
                marketMatch(senderCountry, sourceCurrency),
                { fetchedAt: { $gte: windowStart, $lte: windowEnd } },
              ],
            },
          },
          {
            $addFields: {
              distanceFromTarget: {
                $abs: { $subtract: ["$fetchedAt", targetDate] },
              },
            },
          },
          { $sort: { distanceFromTarget: 1, fetchedAt: -1, _id: -1 } },
          {
            $group: {
              _id: {
                sourceCurrency: "$sourceCurrency",
                currency: "$currency",
                amount: "$amount",
                provider: "$provider",
              },
              snapshot: { $first: "$$ROOT" },
            },
          },
          { $replaceRoot: { newRoot: "$snapshot" } },
          { $sort: { currency: 1, amount: 1 } },
        ])
        .toArray();
      return providerSnapshotViews(documents).map(serializeSnapshot);
    },
    async history({
      days = 30,
      currency = null,
      amount = null,
      senderCountry = "GB",
      sourceCurrency = senderConfig(senderCountry).currency,
    } = {}) {
      const db = await getDatabase();
      const since = new Date(
        Date.now() - (Number(days) || 30) * 24 * 60 * 60 * 1000,
      );
      const match = {
        ...marketMatch(senderCountry, sourceCurrency),
        fetchedAt: { $gte: since },
      };
      if (currency) match.currency = currency;
      if (amount !== null && amount !== "") match.amount = Number(amount);
      const documents = await db
        .collection(collectionName)
        .find(match)
        .sort({ fetchedAt: 1, _id: 1 })
        .toArray();
      return providerSnapshotViews(documents, { history: true })
        .sort((a, b) => a.fetchedAt - b.fetchedAt)
        .map(serializeSnapshot);
    },
    async save(result) {
      return queueWrite(async () => {
        const db = await getDatabase();
        await getAllTimeDataPoints(collectionName, db);
        const saved = await db
          .collection(collectionName)
          .insertOne(conversionDocument(result));
        await db
          .collection(METRICS_COLLECTION)
          .updateOne(
            { _id: `${collectionName}:dataPoints` },
            { $inc: { dataPoints: result.quotes.length } },
          );
        return saved.insertedId.toString();
      });
    },
  };
}

export const conversionStore = createQuoteStore("conversion_snapshots");
