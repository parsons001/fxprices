import { parseQuoteExclusions } from "./quote-exclusions.js";
import {
  parseCurrencyPairs,
  parseInternationalPaymentPairs,
} from "./currency-pairs.js";
import { SENDER_COUNTRIES } from "./sender-countries.js";
import { isAlpha2CountryCode } from "../utils/country-codes.js";
import { getDatabase } from "../db/mongodb.js";

const SETTINGS_COLLECTION = "app_settings";
const SETTINGS_ID = "quote-settings";

export function defaultQuoteAmount(amounts) {
  return amounts.includes(1000) ? 1000 : amounts[0];
}

function parseCurrencyPairMap(configured, fieldName, parsePairs) {
  if (
    !configured ||
    typeof configured !== "object" ||
    Array.isArray(configured)
  )
    throw new Error(
      `"${fieldName}" must be an object keyed by profile country.`,
    );
  const unsupportedCountries = Object.keys(configured).filter(
    (country) => !Object.hasOwn(SENDER_COUNTRIES, country),
  );
  if (unsupportedCountries.length)
    throw new Error(
      `"${fieldName}" contains unsupported profile country "${unsupportedCountries[0]}".`,
    );
  return Object.fromEntries(
    Object.keys(SENDER_COUNTRIES).map((country) => {
      const pairs = configured[country] ?? [];
      if (!Array.isArray(pairs) || !pairs.length)
        throw new Error(
          `"${fieldName}.${country}" must be a non-empty array of currency pairs.`,
        );
      return [country, parsePairs(pairs, fieldName)];
    }),
  );
}

export function parseCurrencySettings(values = {}) {
  const configuredPairs = values.convertCurrencyPairs;
  if (configuredPairs === undefined)
    throw new Error('"convertCurrencyPairs" is required.');
  const convertCurrencyPairs = parseCurrencyPairMap(
    configuredPairs,
    "convertCurrencyPairs",
    parseCurrencyPairs,
  );
  const internationalPaymentsCurrencyPairs = parseCurrencyPairMap(
    values.internationalPaymentsCurrencyPairs,
    "internationalPaymentsCurrencyPairs",
    parseInternationalPaymentPairs,
  );
  const amounts = values.amounts;
  if (amounts === undefined) throw new Error('"amounts" is required.');
  if (!Array.isArray(amounts))
    throw new Error('"amounts" must be an array of positive numbers.');
  if (!amounts.length) throw new Error('"amounts" is required.');

  const parsedAmounts = [...new Set(amounts)];
  if (
    parsedAmounts.some(
      (amount) =>
        typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0,
    )
  ) {
    throw new Error('"amounts" must contain only positive finite numbers.');
  }

  const cardCurrencyPairs = parseCurrencyPairMap(
    values.cardCurrencyPairs,
    "cardCurrencyPairs",
    parseCurrencyPairs,
  );
  return {
    quoteExclusions: parseQuoteExclusions(values.quoteExclusions),
    providerRequestsPerSecond: {
      Wise: 10,
      "Mid-market": 1,
      Revolut: 10,
      Remitly: 10,
      LemFi: 10,
      "Western Union": 10,
      TapTapSend: 10,
      Visa: 10,
      Mastercard: 10,
      ...values.providerRequestsPerSecond,
    },
    providerScheduledRunsStopped: values.providerScheduledRunsStopped ?? {},
    amounts: parsedAmounts,
    convertCurrencyPairs,
    internationalPaymentsCurrencyPairs,
    cardCurrencyPairs,
  };
}

export async function getCurrencySettings(databaseProvider = getDatabase) {
  const collection = (await databaseProvider()).collection(SETTINGS_COLLECTION);
  const document = await collection.findOne({ _id: SETTINGS_ID });
  if (!document?.settings)
    throw new Error(
      "Quote settings are missing from the application database.",
    );
  const settings = document.settings;
  if (
    !settings.convertCurrencyPairs ||
    !settings.internationalPaymentsCurrencyPairs ||
    !settings.cardCurrencyPairs
  )
    throw new Error("Stored quote settings are not in the current format.");
  for (const country of Object.keys(SENDER_COUNTRIES)) {
    const pairs = settings.internationalPaymentsCurrencyPairs[country];
    if (
      !Array.isArray(pairs) ||
      pairs.some((pair) => !isAlpha2CountryCode(pair.destinationCountry))
    )
      throw new Error(
        "Stored international payment pairs require valid destination country codes.",
      );
  }
  return settings;
}

export async function saveCurrencySettings(values, updatedBy) {
  const settings = parseCurrencySettings(values);
  await (await getDatabase()).collection(SETTINGS_COLLECTION).updateOne(
    { _id: SETTINGS_ID },
    {
      $set: {
        settings,
        updatedAt: new Date(),
        updatedBy,
        source: "admin",
      },
    },
    { upsert: true },
  );
  return settings;
}
