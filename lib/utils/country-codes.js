import isoCountries from "i18n-iso-countries";

export function alpha2ToAlpha3(countryCode) {
  if (typeof countryCode !== "string") return undefined;
  return isoCountries.alpha2ToAlpha3(countryCode.trim().toUpperCase());
}

export function alpha3ToAlpha2(countryCode) {
  if (typeof countryCode !== "string") return undefined;
  return isoCountries.alpha3ToAlpha2(countryCode.trim().toUpperCase());
}

export function isAlpha2CountryCode(countryCode) {
  return alpha2ToAlpha3(countryCode) !== undefined;
}
