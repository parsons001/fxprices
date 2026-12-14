import { fetchJson } from "../../shared/http.js";

export function fetchSendData({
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
  return fetchJson(`https://wise.com/gateway/v1/price?${params}`);
}
