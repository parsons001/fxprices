import { isAlpha2CountryCode } from "../utils/country-codes.js";

export function parseCurrencyPairs(value, fieldName = "currencyPairs") {
  if (!Array.isArray(value))
    throw new Error(
      `"${fieldName}" must be an array of SOURCE:TARGET strings.`,
    );
  return value
    .map((entry) => {
      if (typeof entry !== "string")
        throw new Error(`"${fieldName}" entries must be strings.`);
      const match = entry
        .trim()
        .toUpperCase()
        .match(/^([A-Z]{3})\s*:\s*([A-Z]{3})$/);
      if (!match) {
        throw new Error(
          `Invalid "${fieldName}" entry "${entry}". Use three-letter codes as SOURCE:TARGET.`,
        );
      }
      return { sourceCurrency: match[1], currency: match[2] };
    })
    .filter(
      (pair, index, pairs) =>
        pairs.findIndex(
          (candidate) =>
            candidate.sourceCurrency === pair.sourceCurrency &&
            candidate.currency === pair.currency,
        ) === index,
    );
}

export function parseInternationalPaymentPairs(
  value,
  fieldName = "internationalPaymentsCurrencyPairs",
) {
  if (!Array.isArray(value))
    throw new Error(
      `"${fieldName}" must be an array of currency pairs with destination country codes.`,
    );
  const parsedPairs = value.map((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry))
      throw new Error(
        `"${fieldName}" entries must include sourceCurrency, currency, and destinationCountry.`,
      );
    const [pair] = parseCurrencyPairs(
      [`${entry.sourceCurrency}:${entry.currency}`],
      fieldName,
    );
    const destinationCountry =
      typeof entry.destinationCountry === "string"
        ? entry.destinationCountry.trim().toUpperCase()
        : "";
    if (!isAlpha2CountryCode(destinationCountry))
      throw new Error(
        `"${fieldName}" entries require a valid ISO-2 destinationCountry code.`,
      );
    return { ...pair, destinationCountry };
  });
  const pairsByCurrencyPair = new Map();
  for (const pair of parsedPairs) {
    const key = `${pair.sourceCurrency}:${pair.currency}`;
    const existing = pairsByCurrencyPair.get(key);
    if (existing && existing.destinationCountry !== pair.destinationCountry)
      throw new Error(
        `"${fieldName}" pair "${key}" cannot have multiple destination countries.`,
      );
    if (!existing) pairsByCurrencyPair.set(key, pair);
  }
  return [...pairsByCurrencyPair.values()];
}

export function sourceCurrenciesForPairs(currencyPairs) {
  return [
    ...new Set(currencyPairs.map(({ sourceCurrency }) => sourceCurrency)),
  ];
}

export function currencyPairsForCountry(
  settings,
  senderCountry,
  mode = "convert",
) {
  const countryPairs = (pairsByCountry) =>
    senderCountry
      ? (pairsByCountry?.[senderCountry] ?? [])
      : Object.values(pairsByCountry ?? {}).flat();
  if (mode === "send") {
    if (settings.internationalPaymentsCurrencyPairs)
      return countryPairs(settings.internationalPaymentsCurrencyPairs);
    const convertPairs = countryPairs(
      settings.convertCurrencyPairs ?? settings.currencyPairs,
    );
    const legacySendPairs = countryPairs(settings.sendCurrencyPairs);
    return [
      ...convertPairs,
      ...legacySendPairs.filter(
        ({ sourceCurrency, currency }) =>
          !convertPairs.some(
            (pair) =>
              pair.sourceCurrency === sourceCurrency &&
              pair.currency === currency,
          ),
      ),
    ];
  }
  if (mode === "both") {
    const convertPairs = countryPairs(
      settings.convertCurrencyPairs ?? settings.currencyPairs,
    );
    const paymentsPairs = settings.internationalPaymentsCurrencyPairs
      ? countryPairs(settings.internationalPaymentsCurrencyPairs)
      : [
          ...convertPairs,
          ...countryPairs(settings.sendCurrencyPairs).filter(
            ({ sourceCurrency, currency }) =>
              !convertPairs.some(
                (pair) =>
                  pair.sourceCurrency === sourceCurrency &&
                  pair.currency === currency,
              ),
          ),
        ];
    return [
      ...convertPairs,
      ...paymentsPairs.filter(
        ({ sourceCurrency, currency }) =>
          !convertPairs.some(
            (pair) =>
              pair.sourceCurrency === sourceCurrency &&
              pair.currency === currency,
          ),
      ),
    ];
  }
  return countryPairs(settings.convertCurrencyPairs ?? settings.currencyPairs);
}

export function sourceCurrenciesForCountry(
  settings,
  senderCountry,
  mode = "convert",
) {
  return sourceCurrenciesForPairs(
    currencyPairsForCountry(settings, senderCountry, mode),
  );
}

export function targetCurrenciesForSource(sourceCurrency, currencyPairs) {
  return currencyPairs
    .filter((pair) => pair.sourceCurrency === sourceCurrency)
    .map((pair) => pair.currency);
}

export function isCurrencyPairSupported(
  sourceCurrency,
  currency,
  currencyPairs,
) {
  return currencyPairs.some(
    (pair) =>
      pair.sourceCurrency === sourceCurrency && pair.currency === currency,
  );
}

export function resolveSourceCurrency(
  requestedSourceCurrency,
  profileCurrency,
  requestedTargetCurrency,
  currencyPairs,
) {
  const sourceCurrencies = sourceCurrenciesForPairs(currencyPairs);
  if (sourceCurrencies.includes(requestedSourceCurrency))
    return requestedSourceCurrency;
  const targetSources = currencyPairs
    .filter(({ currency }) => currency === requestedTargetCurrency)
    .map(({ sourceCurrency }) => sourceCurrency);
  if (
    sourceCurrencies.includes(profileCurrency) &&
    (!requestedTargetCurrency || targetSources.includes(profileCurrency))
  )
    return profileCurrency;
  return targetSources[0] ?? sourceCurrencies[0];
}
