import { parseQuoteExclusions } from "./quote-exclusions.js";
import { getAll } from "@vercel/global-config";
import { parseCurrencyPairs } from "./currency-pairs.js";
import { SENDER_COUNTRIES } from "./sender-countries.js";
import { getDatabase } from "../db/mongodb.js";

const GLOBAL_CONFIG_KEYS = [
  "FX_CURRENCY_PAIRS",
  "FX_SEND_CURRENCY_PAIRS",
  "FX_AMOUNTS",
  "FX_QUOTE_EXCLUSIONS",
];
const SETTINGS_COLLECTION = "app_settings";
const SETTINGS_ID = "quote-settings";

export function defaultQuoteAmount(amounts) {
  return amounts.includes(1000) ? 1000 : amounts[0];
}

function parseCurrencyPairMap(
  configured,
  configKey,
  { required = false } = {},
) {
  if (
    !configured ||
    typeof configured !== "object" ||
    Array.isArray(configured)
  )
    throw new Error(
      `Global Config "${configKey}" must be an object keyed by profile country.`,
    );
  const unsupportedCountries = Object.keys(configured).filter(
    (country) => !Object.hasOwn(SENDER_COUNTRIES, country),
  );
  if (unsupportedCountries.length)
    throw new Error(
      `Global Config "${configKey}" contains unsupported profile country "${unsupportedCountries[0]}".`,
    );
  return Object.fromEntries(
    Object.keys(SENDER_COUNTRIES).map((country) => {
      const pairs = configured[country] ?? [];
      if (!Array.isArray(pairs) || (required && !pairs.length))
        throw new Error(
          `Global Config "${configKey}.${country}" must be ${
            required ? "a non-empty" : "an"
          } array of SOURCE:TARGET strings.`,
        );
      return [country, parseCurrencyPairs(pairs, configKey)];
    }),
  );
}

export function parseGlobalCurrencySettings(values = {}) {
  const useSeparateConfigs =
    values.FX_CONVERT_CURRENCY_PAIRS !== undefined ||
    values.FX_INTERNATIONAL_PAYMENTS_CURRENCY_PAIRS !== undefined;
  const convertConfigKey = useSeparateConfigs
    ? "FX_CONVERT_CURRENCY_PAIRS"
    : "FX_CURRENCY_PAIRS";
  const configuredPairs = values[convertConfigKey];
  if (configuredPairs === undefined)
    throw new Error(`Global Config key "${convertConfigKey}" is required.`);
  const convertCurrencyPairs = parseCurrencyPairMap(
    configuredPairs,
    convertConfigKey,
    { required: true },
  );
  const sendCurrencyPairs = useSeparateConfigs
    ? parseCurrencyPairMap(
        values.FX_INTERNATIONAL_PAYMENTS_CURRENCY_PAIRS,
        "FX_INTERNATIONAL_PAYMENTS_CURRENCY_PAIRS",
        { required: true },
      )
    : (() => {
        const extraPairs = parseCurrencyPairMap(
          values.FX_SEND_CURRENCY_PAIRS ?? {},
          "FX_SEND_CURRENCY_PAIRS",
        );
        return Object.fromEntries(
          Object.keys(SENDER_COUNTRIES).map((country) => [
            country,
            [
              ...convertCurrencyPairs[country],
              ...extraPairs[country].filter(
                ({ sourceCurrency, currency }) =>
                  !convertCurrencyPairs[country].some(
                    (pair) =>
                      pair.sourceCurrency === sourceCurrency &&
                      pair.currency === currency,
                  ),
              ),
            ],
          ]),
        );
      })();
  const amounts = values.FX_AMOUNTS;
  if (amounts === undefined)
    throw new Error('Global Config key "FX_AMOUNTS" is required.');
  if (!Array.isArray(amounts))
    throw new Error(
      'Global Config "FX_AMOUNTS" must be an array of positive numbers.',
    );
  if (!amounts.length)
    throw new Error('Global Config key "FX_AMOUNTS" is required.');

  const parsedAmounts = [...new Set(amounts)];
  if (
    parsedAmounts.some(
      (amount) =>
        typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0,
    )
  ) {
    throw new Error(
      'Global Config "FX_AMOUNTS" must contain only positive finite numbers.',
    );
  }

  return {
    quoteExclusions: parseQuoteExclusions(values.FX_QUOTE_EXCLUSIONS),
    amounts: parsedAmounts,
    convertCurrencyPairs,
    internationalPaymentsCurrencyPairs: sendCurrencyPairs,
  };
}

export function normalizeStoredCurrencySettings(settings) {
  if (
    settings?.convertCurrencyPairs &&
    settings?.internationalPaymentsCurrencyPairs
  )
    return settings;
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
  return {
    quoteExclusions: settings.quoteExclusions ?? [],
    amounts: settings.amounts,
    convertCurrencyPairs,
    internationalPaymentsCurrencyPairs,
  };
}

export async function getCurrencySettings() {
  const collection = (await getDatabase()).collection(SETTINGS_COLLECTION);
  let document = await collection.findOne({ _id: SETTINGS_ID });
  if (!document) {
    const values = await getAll(GLOBAL_CONFIG_KEYS);
    const settings = parseGlobalCurrencySettings(values);
    try {
      await collection.updateOne(
        { _id: SETTINGS_ID },
        {
          $setOnInsert: {
            settings,
            updatedAt: new Date(),
            source: "global-config-migration",
          },
        },
        { upsert: true },
      );
    } catch (error) {
      if (error?.code !== 11000) throw error;
    }
    document = await collection.findOne({ _id: SETTINGS_ID });
  }
  if (!document?.settings)
    throw new Error(
      "Quote settings are missing from the application database.",
    );
  const settings = normalizeStoredCurrencySettings(document.settings);
  if (settings !== document.settings) {
    await collection.updateOne(
      {
        _id: SETTINGS_ID,
        "settings.convertCurrencyPairs": { $exists: false },
      },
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
  const settings = parseGlobalCurrencySettings(values);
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
