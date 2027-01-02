import { fetchJson } from "../shared/http.js";
import { midMarketPairs } from "../../quote-plan.js";

const RATES_URL = "https://api.wise.com/2026Q4/rates";

export async function fetchMidMarketRates(countries, settings) {
  const configuredPairs = midMarketPairs(countries, settings);
  if (!configuredPairs.length) return { rates: [], missingPairs: [] };

  const rates = new Map();
  const requested = new Map();
  for (const pair of configuredPairs) {
    const key = `${pair.sourceCurrency}:${pair.currency}`;
    if (pair.sourceCurrency === pair.currency) {
      rates.set(key, { ...pair, rate: 1, rateAt: new Date() });
    } else {
      requested.set(key, pair);
    }
  }
  const token = process.env.WISE_API_TOKEN;
  if (!token) throw new Error("WISE_API_TOKEN is not configured");
  const data = await fetchJson(RATES_URL, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!Array.isArray(data)) throw new Error("Invalid Wise rates response");

  for (const item of data) {
    const key = `${item?.source}:${item?.target}`;
    if (!requested.has(key)) continue;
    const rateAt = new Date(item.time);
    if (
      !Number.isFinite(item.rate) ||
      item.rate <= 0 ||
      !Number.isFinite(rateAt.getTime())
    )
      throw new Error(`Invalid Wise rate for ${key}`);
    if (rates.has(key)) throw new Error(`Duplicate Wise rate for ${key}`);
    const { sourceCurrency, currency } = requested.get(key);
    rates.set(key, { sourceCurrency, currency, rate: item.rate, rateAt });
  }

  const missing = [...requested.keys()].filter((key) => !rates.has(key));
  const missingPairs = missing.map((key) => requested.get(key));
  const availableRates = configuredPairs
    .filter((pair) => rates.has(`${pair.sourceCurrency}:${pair.currency}`))
    .map((pair) => rates.get(`${pair.sourceCurrency}:${pair.currency}`));
  return { rates: availableRates, missingPairs };
}
