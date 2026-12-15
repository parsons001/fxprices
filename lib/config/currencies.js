import { parseQuoteExclusions } from "./quote-exclusions.js";
import {
  parseCurrencyPairs,
  parseInternationalPaymentPairs,
} from "./currency-pairs.js";
import { SENDER_COUNTRIES } from "./sender-countries.js";
import { LEGACY_DESTINATION_COUNTRIES } from "../db/migrations/legacy-send-countries.js";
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

  return {
    quoteExclusions: parseQuoteExclusions(values.quoteExclusions),
    amounts: parsedAmounts,
    convertCurrencyPairs,
    internationalPaymentsCurrencyPairs,
  };
}

export function normalizeStoredCurrencySettings(settings) {
  const convertCurrencyPairs =
    settings?.convertCurrencyPairs ?? settings?.currencyPairs;
  if (!convertCurrencyPairs) return settings;
  const internationalPaymentsCurrencyPairs =
    settings?.internationalPaymentsCurrencyPairs ??
    Object.fromEntries(
      Object.keys(SENDER_COUNTRIES).map((country) => [
        country,
        [
          ...(convertCurrencyPairs[country] ?? []),
          ...(settings.sendCurrencyPairs?.[country] ?? []).filter(
            ({ sourceCurrency, currency }) =>
              !(convertCurrencyPairs[country] ?? []).some(
                (pair) =>
                  pair.sourceCurrency === sourceCurrency &&
                  pair.currency === currency,
              ),
          ),
        ],
      ]),
    );
  const normalizedPayments = Object.fromEntries(
    Object.keys(SENDER_COUNTRIES).map((country) => [
      country,
      (internationalPaymentsCurrencyPairs[country] ?? []).map((pair) => {
        if (pair.destinationCountry !== undefined) {
          const destinationCountry =
            typeof pair.destinationCountry === "string"
              ? pair.destinationCountry.trim().toUpperCase()
              : "";
          if (!isAlpha2CountryCode(destinationCountry))
            throw new Error(
              `Stored international payments pair "${pair.sourceCurrency}:${pair.currency}" has an invalid destination country code.`,
            );
          return destinationCountry === pair.destinationCountry
            ? pair
            : { ...pair, destinationCountry };
        }
        const destinationCountry = LEGACY_DESTINATION_COUNTRIES[pair.currency];
        if (!destinationCountry)
          throw new Error(
            `Stored international payments pair "${pair.sourceCurrency}:${pair.currency}" is missing a destination country code.`,
          );
        return { ...pair, destinationCountry };
      }),
    ]),
  );
  const paymentsUnchanged = Object.keys(SENDER_COUNTRIES).every((country) => {
    const storedPairs =
      settings?.internationalPaymentsCurrencyPairs?.[country] ?? [];
    const normalizedPairs = normalizedPayments[country] ?? [];
    return (
      storedPairs.length === normalizedPairs.length &&
      storedPairs.every((pair, index) => pair === normalizedPairs[index])
    );
  });
  if (
    settings?.convertCurrencyPairs &&
    settings?.internationalPaymentsCurrencyPairs &&
    paymentsUnchanged
  )
    return settings;
  return {
    quoteExclusions: settings.quoteExclusions ?? [],
    amounts: settings.amounts,
    convertCurrencyPairs,
    internationalPaymentsCurrencyPairs: normalizedPayments,
  };
}

export async function getCurrencySettings(databaseProvider = getDatabase) {
  const collection = (await databaseProvider()).collection(SETTINGS_COLLECTION);
  const document = await collection.findOne({ _id: SETTINGS_ID });
  if (!document?.settings)
    throw new Error(
      "Quote settings are missing from the application database.",
    );
  const settings = normalizeStoredCurrencySettings(document.settings);
  if (settings !== document.settings) {
    await collection.updateOne(
      { _id: SETTINGS_ID, settings: document.settings },
      {
        $set: {
          settings,
          updatedAt: new Date(),
          source: "admin-settings-migration",
        },
      },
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
