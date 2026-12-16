import { conversionStore } from "./db/conversion-store.js";
import { sendStore } from "./db/send-store.js";
import { getCurrencySettings } from "./config/currencies.js";
import { currencyPairsForCountry } from "./config/currency-pairs.js";
import { SENDER_COUNTRIES } from "./config/sender-countries.js";

const PUBLIC_DATA_ORIGIN = "https://fxprices.vercel.app";

function hasUsableMongoUri() {
  const uri = process.env.MONGODB_URI?.trim();
  return Boolean(uri && !uri.includes("[SENSITIVE]"));
}

async function fetchPublicJson(path) {
  const response = await fetch(`${PUBLIC_DATA_ORIGIN}${path}`, {
    cache: "no-store",
    headers: { accept: "application/json" },
  });
  if (!response.ok) throw new Error("Public quote data is unavailable.");
  return response.json();
}

function namesForCurrency(code) {
  return new Intl.DisplayNames(["en"], { type: "currency" }).of(code) ?? code;
}

function makePair(sourceCurrency, currency, senderCountry) {
  return {
    sourceCurrency,
    currency,
    senderCountry,
    countryName: SENDER_COUNTRIES[senderCountry]?.name ?? senderCountry,
    sourceName: namesForCurrency(sourceCurrency),
    targetName: namesForCurrency(currency),
    slug: `${sourceCurrency.toLowerCase()}-${currency.toLowerCase()}`,
  };
}

function pairsFromSettings(settings) {
  const pairsBySlug = new Map();
  for (const senderCountry of Object.keys(SENDER_COUNTRIES)) {
    for (const pair of settings.convertCurrencyPairs?.[senderCountry] ?? []) {
      if (pair.sourceCurrency === pair.currency) continue;
      const slug = `${pair.sourceCurrency.toLowerCase()}-${pair.currency.toLowerCase()}`;
      if (!pairsBySlug.has(slug)) {
        pairsBySlug.set(
          slug,
          makePair(pair.sourceCurrency, pair.currency, senderCountry),
        );
      }
    }
  }
  return [...pairsBySlug.values()].sort(
    (a, b) =>
      a.sourceCurrency.localeCompare(b.sourceCurrency) ||
      a.currency.localeCompare(b.currency),
  );
}

export async function getPublicSiteConfig() {
  if (hasUsableMongoUri()) {
    try {
      const settings = await getCurrencySettings();
      const pairs = pairsFromSettings(settings);
      return {
        pairs,
        amounts: settings.amounts,
        defaultPair:
          pairs.find(
            (pair) => pair.sourceCurrency === "GBP" && pair.currency === "EUR",
          ) ??
          pairs[0] ??
          null,
      };
    } catch {
      // Fall through to the public read-only API when local database access is unavailable.
    }
  }

  const responses = await Promise.allSettled(
    Object.keys(SENDER_COUNTRIES).map(async (senderCountry) => {
      const query = new URLSearchParams({ senderCountry });
      return fetchPublicJson(`/api/convert/meta?${query.toString()}`);
    }),
  );
  const pairsBySlug = new Map();
  const amounts = new Set();

  for (const response of responses) {
    if (response.status !== "fulfilled") continue;
    const metadata = response.value;
    for (const amount of metadata.amounts ?? []) amounts.add(amount);
    for (const pair of metadata.currencyPairs ?? []) {
      if (pair.sourceCurrency === pair.currency) continue;
      const slug = `${pair.sourceCurrency.toLowerCase()}-${pair.currency.toLowerCase()}`;
      if (!pairsBySlug.has(slug)) {
        pairsBySlug.set(
          slug,
          makePair(pair.sourceCurrency, pair.currency, metadata.senderCountry),
        );
      }
    }
  }

  const pairs = [...pairsBySlug.values()].sort(
    (a, b) =>
      a.sourceCurrency.localeCompare(b.sourceCurrency) ||
      a.currency.localeCompare(b.currency),
  );
  const sortedAmounts = [...amounts].sort((a, b) => a - b);
  return {
    pairs,
    amounts: sortedAmounts,
    defaultPair:
      pairs.find(
        (pair) => pair.sourceCurrency === "GBP" && pair.currency === "EUR",
      ) ??
      pairs[0] ??
      null,
  };
}

export function findPublicPair(pairs, slug) {
  if (typeof slug !== "string" || !/^[a-z]{3}-[a-z]{3}$/i.test(slug)) {
    return null;
  }
  const normalizedSlug = slug.toLowerCase();
  return pairs.find((pair) => pair.slug === normalizedSlug) ?? null;
}

export function supportedPublicAmount(amount, amounts) {
  const parsedAmount = Number(amount);
  return amounts.includes(parsedAmount) ? parsedAmount : (amounts[0] ?? null);
}

function makeSendMarkets(senderCountry, pairs) {
  return pairs.map((pair) => ({
    ...makePair(pair.sourceCurrency, pair.currency, senderCountry),
    destinationCountry: pair.destinationCountry,
    value: `${senderCountry}|${pair.sourceCurrency}|${pair.currency}`,
  }));
}

function makePublicSendConfig(markets, amounts) {
  const sortedAmounts = [...new Set(amounts)].sort((a, b) => a - b);
  return {
    markets,
    amounts: sortedAmounts,
    defaultMarket:
      markets.find(
        (market) =>
          market.senderCountry === "GB" &&
          market.sourceCurrency === "GBP" &&
          market.currency === "EUR",
      ) ??
      markets[0] ??
      null,
  };
}

export function findPublicSendMarket(markets, value) {
  if (typeof value !== "string") return null;
  return markets.find((market) => market.value === value) ?? null;
}

export async function getPublicSendConfig() {
  if (hasUsableMongoUri()) {
    try {
      const settings = await getCurrencySettings();
      const markets = Object.keys(SENDER_COUNTRIES).flatMap((senderCountry) =>
        makeSendMarkets(
          senderCountry,
          currencyPairsForCountry(settings, senderCountry, "send"),
        ),
      );
      return makePublicSendConfig(markets, settings.amounts);
    } catch {
      // Fall through to the public read-only API when local database access is unavailable.
    }
  }

  const responses = await Promise.allSettled(
    Object.keys(SENDER_COUNTRIES).map(async (senderCountry) => {
      const query = new URLSearchParams({ senderCountry });
      return fetchPublicJson(`/api/send/meta?${query.toString()}`);
    }),
  );
  const markets = [];
  const amounts = new Set();

  for (const response of responses) {
    if (response.status !== "fulfilled") continue;
    const metadata = response.value;
    for (const amount of metadata.amounts ?? []) amounts.add(amount);
    markets.push(
      ...makeSendMarkets(metadata.senderCountry, metadata.currencyPairs ?? []),
    );
  }

  return makePublicSendConfig(markets, [...amounts]);
}

export async function getPublicSendSnapshots(market, amount) {
  if (!market || !Number.isFinite(amount)) return [];
  const markets = [{ currency: market.currency, amount }];

  if (hasUsableMongoUri()) {
    try {
      return await sendStore.latest({
        senderCountry: market.senderCountry,
        sourceCurrency: market.sourceCurrency,
        markets,
      });
    } catch {
      // Public quote reads remain available through the deployed read-only endpoint.
    }
  }

  try {
    const query = new URLSearchParams({
      senderCountry: market.senderCountry,
      sourceCurrency: market.sourceCurrency,
      currency: market.currency,
      amount: String(amount),
    });
    const data = await fetchPublicJson(`/api/send?${query.toString()}`);
    return Array.isArray(data.snapshots) ? data.snapshots : [];
  } catch {
    return [];
  }
}

export async function getPublicPairSnapshots(pair, amount) {
  if (!pair || !Number.isFinite(amount)) return [];
  const markets = [{ currency: pair.currency, amount }];

  if (hasUsableMongoUri()) {
    try {
      return await conversionStore.latest({
        senderCountry: pair.senderCountry,
        sourceCurrency: pair.sourceCurrency,
        markets,
      });
    } catch {
      // Public quote reads remain available through the deployed read-only endpoint.
    }
  }

  try {
    const query = new URLSearchParams({
      senderCountry: pair.senderCountry,
      sourceCurrency: pair.sourceCurrency,
      currency: pair.currency,
      amount: String(amount),
    });
    const data = await fetchPublicJson(`/api/convert?${query.toString()}`);
    return Array.isArray(data.snapshots) ? data.snapshots : [];
  } catch {
    return [];
  }
}
