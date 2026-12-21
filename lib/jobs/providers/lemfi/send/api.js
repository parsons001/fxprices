import { senderConfig } from "../../../../config/sender-countries.js";
import { fetchJson } from "../../shared/http.js";

export async function fetchSendData({
  senderCountry,
  sourceCurrency,
  currency,
}) {
  const url = new URL("https://lemfi.com/api/exchange-quote");
  url.search = new URLSearchParams({
    from: sourceCurrency,
    to: currency,
    country: senderConfig(senderCountry).name,
    lang: "en",
  });
  return fetchJson(url);
}
