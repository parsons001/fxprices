import { fetchConversionJson } from "../../shared/http.js";

export function fetchConversionData({
  amount,
  sourceCurrency,
  currency,
  senderCountry,
}) {
  const params = new URLSearchParams({
    sourceAmount: String(amount),
    sourceCurrency,
    targetCurrency: currency,
    profileType: "PERSONAL",
    profileCountry: senderCountry,
    markers: "FCF_PRICING",
  });
  return fetchConversionJson(`https://wise.com/gateway/v1/price?${params}`);
}
