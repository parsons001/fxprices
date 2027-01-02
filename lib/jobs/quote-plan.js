// Expand configured markets into provider requests.
import { isQuoteExcluded } from "../config/quote-exclusions.js";
import { currencyPairsForCountry } from "../config/currency-pairs.js";

export const MID_MARKET_PROVIDER = "Mid-market";
export const PROVIDERS = [
  "Wise",
  MID_MARKET_PROVIDER,
  "Revolut",
  "Remitly",
  "LemFi",
  "Western Union",
  "TapTapSend",
  "Visa",
  "Mastercard",
];

// Build configured quote markets and their eligible providers.
export function buildQuoteMarkets(countries, settings) {
  const providersByMode = {
    convert: ["Wise", "Revolut"],
    send: [
      "Wise",
      "Revolut",
      "Remitly",
      "LemFi",
      "Western Union",
      "TapTapSend",
    ],
    spend: ["Wise", "Visa", "Mastercard"],
  };
  return ["convert", "send", "spend"].flatMap((mode) =>
    countries.flatMap((senderCountry) =>
      currencyPairsForCountry(settings, senderCountry, mode).flatMap(
        ({ sourceCurrency, currency }) =>
          settings.amounts
            .map((amount) => {
              const context = {
                mode,
                senderCountry,
                sourceCurrency,
                currency,
                amount,
              };
              const providers = providersByMode[mode].filter(
                (provider) =>
                  !isQuoteExcluded(settings, { ...context, provider }),
              );
              return { context, providers };
            })
            .filter((market) => market.providers.length),
      ),
    ),
  );
}

export function providerRequests(provider, countries, settings) {
  if (!PROVIDERS.includes(provider)) throw new Error("Invalid quote provider");
  if (provider === MID_MARKET_PROVIDER)
    return midMarketPairs(countries, settings).length
      ? [{ mode: "mid-market" }]
      : [];
  return buildQuoteMarkets(countries, settings)
    .filter((market) => market.providers.includes(provider))
    .map(({ context }) => context);
}

export function midMarketPairs(countries, settings) {
  const pairs = new Map();
  for (const mode of ["convert", "send", "spend"]) {
    for (const senderCountry of countries) {
      for (const { sourceCurrency, currency } of currencyPairsForCountry(
        settings,
        senderCountry,
        mode,
      )) {
        pairs.set(`${sourceCurrency}:${currency}`, {
          sourceCurrency,
          currency,
        });
      }
    }
  }
  return [...pairs.values()];
}
