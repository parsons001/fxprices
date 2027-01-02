import { providerSnapshotViews } from "../quotes/provider-snapshots.js";
import { getDatabase } from "./mongodb.js";
import { senderConfig } from "../config/sender-countries.js";

const LATEST_WINDOW_MS = 6 * 60 * 60 * 1000;

function serializeSnapshot({ _id, fetchedAt, ...document }) {
  return {
    ...document,
    id: _id.toString(),
    providerRunId: document.providerRunId?.toString(),
    fetchedAt: fetchedAt.toISOString(),
  };
}

export function createQuoteStore(collectionName) {
  return {
    async latest({
      senderCountry = "GB",
      sourceCurrency = senderConfig(senderCountry).currency,
      markets,
    } = {}) {
      if (!Array.isArray(markets)) {
        throw new TypeError("Markets are required to read latest quotes.");
      }
      if (!markets.length) return [];
      const db = await getDatabase();
      const collection = db.collection(collectionName);
      const providers =
        collectionName === "send_snapshots"
          ? [
              "Wise",
              "Revolut",
              "Remitly",
              "LemFi",
              "Western Union",
              "TapTapSend",
            ]
          : collectionName === "spend_snapshots"
            ? ["Wise", "Visa", "Mastercard"]
            : ["Wise", "Revolut"];
      const marketKeys = new Set(
        markets.map(({ currency, amount }) =>
          JSON.stringify([currency, amount]),
        ),
      );
      const currencies = [...new Set(markets.map(({ currency }) => currency))];
      const amounts = [...new Set(markets.map(({ amount }) => amount))];
      const recentSnapshots = await collection
        .find({
          senderCountry,
          sourceCurrency,
          currency: { $in: currencies },
          amount: { $in: amounts },
          provider: { $in: providers },
          fetchedAt: { $gte: new Date(Date.now() - LATEST_WINDOW_MS) },
        })
        .sort({ fetchedAt: -1, _id: -1 })
        .toArray();

      const latestByMarketProvider = new Map();
      for (const snapshot of recentSnapshots) {
        const { currency, amount, provider } = snapshot;
        if (!marketKeys.has(JSON.stringify([currency, amount]))) continue;
        const key = JSON.stringify([currency, amount, provider]);
        if (!latestByMarketProvider.has(key)) {
          latestByMarketProvider.set(key, snapshot);
        }
      }

      const missingLookups = [];
      for (const { currency, amount } of markets) {
        for (const provider of providers) {
          const key = JSON.stringify([currency, amount, provider]);
          if (latestByMarketProvider.has(key)) continue;
          missingLookups.push(
            collection.findOne(
              { senderCountry, sourceCurrency, currency, amount, provider },
              { sort: { fetchedAt: -1, _id: -1 } },
            ),
          );
        }
      }
      const olderSnapshots = await Promise.all(missingLookups);
      const snapshots = [
        ...latestByMarketProvider.values(),
        ...olderSnapshots.filter(Boolean),
      ];
      return providerSnapshotViews(snapshots)
        .sort(
          (a, b) => a.currency.localeCompare(b.currency) || a.amount - b.amount,
        )
        .map(serializeSnapshot);
    },
    async nearestSnapshot({
      target,
      senderCountry = "GB",
      sourceCurrency = senderConfig(senderCountry).currency,
    }) {
      const targetDate = new Date(target);
      const windowStart = new Date(targetDate.getTime() - 60 * 60 * 1000);
      const windowEnd = new Date(targetDate.getTime() + 60 * 60 * 1000);
      const db = await getDatabase();
      const documents = await db
        .collection(collectionName)
        .aggregate([
          {
            $match: {
              $and: [
                { senderCountry, sourceCurrency },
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
        senderCountry,
        sourceCurrency,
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
  };
}

export const conversionStore = createQuoteStore("conversion_snapshots");
