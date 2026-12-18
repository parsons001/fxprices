import { getDatabase } from "./mongodb.js";

// Count the saved data itself; totals do not depend on run history or baseline counters.
export async function readQuoteDataPoints(collectionName) {
  const db = await getDatabase();
  const [total] = await db
    .collection(collectionName)
    .aggregate([
      {
        $group: {
          _id: null,
          dataPoints: { $sum: { $size: { $ifNull: ["$quotes", []] } } },
        },
      },
    ])
    .toArray();
  return total?.dataPoints ?? 0;
}
