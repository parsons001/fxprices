import { parseCurrencyPairs } from "../lib/config/currency-pairs.js";

const currencyPairs = parseCurrencyPairs([
  "GBP:AED",
  "GBP:AUD",
  "GBP:CAD",
  "GBP:EUR",
  "GBP:USD",
  "GBP:PLN",
  "GBP:RON",
  "GBP:CHF",
  "GBP:ZAR",
  "GBP:INR",
  "GBP:PHP",
  "GBP:BDT",
  "GBP:PKR",
  "GBP:JPY",
  "EUR:AED",
  "EUR:AUD",
  "EUR:CAD",
  "EUR:USD",
  "EUR:PLN",
  "EUR:RON",
  "EUR:CHF",
  "EUR:ZAR",
  "EUR:INR",
  "EUR:PHP",
  "EUR:BDT",
  "EUR:PKR",
  "EUR:JPY",
  "EUR:GBP",
]).map((pair) => ({
  ...pair,
  destinationCountry: {
    AED: "AE",
    AUD: "AU",
    CAD: "CA",
    EUR: "ES",
    USD: "US",
    PLN: "PL",
    RON: "RO",
    CHF: "CH",
    ZAR: "ZA",
    INR: "IN",
    PHP: "PH",
    BDT: "BD",
    PKR: "PK",
    JPY: "JP",
    GBP: "GB",
  }[pair.currency],
}));

export async function getTestCurrencySettings() {
  return {
    amounts: [100, 500, 1000, 5000, 10000],
    convertCurrencyPairs: { GB: currencyPairs, IE: currencyPairs },
    internationalPaymentsCurrencyPairs: {
      GB: currencyPairs,
      IE: currencyPairs,
    },
  };
}
