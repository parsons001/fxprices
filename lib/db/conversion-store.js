import { providerSnapshotViews } from "../quotes/provider-snapshots.js";
import { getDatabase } from "./mongodb.js";
import { markupFor } from "../utils/format.js";
import { createWriteQueue } from "./write-queue.js";
import { senderConfig } from "../config/sender-countries.js";

const queueWrite = (globalThis.fxQuoteWriteQueue ??= createWriteQueue(5));
const dataPointCountInitializations =
  (globalThis.fxDataPointCountInitializations ??= new Map());
const METRICS_COLLECTION = "quote_metrics";

export function countryMatch(senderCountry) {
  if (senderCountry !== "GB") return { senderCountry };
  return {
    $or: [
      { senderCountry: "GB" },
      { senderCountry: { $exists: false }, sourceCurrency: "GBP" },
    ],
  };
}

function marketMatch(senderCountry, sourceCurrency) {
  if (senderCountry !== "GB" || sourceCurrency !== "GBP")
    return { senderCountry, sourceCurrency };

  return {
    $or: [
      { senderCountry: "GB", sourceCurrency: "GBP" },
      { senderCountry: "GB", sourceCurrency: { $exists: false } },
      { senderCountry: { $exists: false }, sourceCurrency: "GBP" },
    ],
  };
}

function serializeSnapshot({ _id, fetchedAt, ...document }) {
  return {
    ...document,
    quotes: document.quotes.map(normalizeQuoteAmount),
    id: _id.toString(),
    fetchedAt: fetchedAt.toISOString(),
  };
}

function normalizeQuoteAmount(quote) {
  const { costGbp, ...normalizedQuote } = quote;
  return {
    ...normalizedQuote,
    sourceAmount: quote.sourceAmount ?? costGbp,
  };
}

export function conversionDocument(result) {
  const midMarketRate =
    result.quotes.find((quote) => quote.provider === "Wise")?.rate ?? null;
  return {
    schemaVersion: 1,
    ...(result.recipientCountry
      ? { recipientCountry: result.recipientCountry }
      : {}),
    senderCountry: result.senderCountry ?? "GB",
    sourceCurrency: result.sourceCurrency ?? "GBP",
    currency: result.currency,
    amount: result.amount,
    fetchedAt: new Date(result.fetchedAt),
    midMarketRate,
    quotes: result.quotes.map((quote) => {
      const normalizedQuote = normalizeQuoteAmount(quote);
      return {
        ...normalizedQuote,
        markupPct: markupFor(normalizedQuote, midMarketRate),
      };
    }),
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
        const snapshots = await Promise.all(
          markets.flatMap(({ currency, amount }) =>
            [null, ...providers].map((provider) =>
              collection.findOne(
                {
                  $and: [
                    marketMatch(senderCountry, sourceCurrency),
                    { currency, amount },
                    provider ? { provider } : { provider: { $exists: false } },
                  ],
                },
                { sort: { fetchedAt: -1, _id: -1 } },
              ),
            ),
          ),
        );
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
                provider: { $ifNull: ["$provider", "legacy"] },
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
                provider: { $ifNull: ["$provider", "legacy"] },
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
