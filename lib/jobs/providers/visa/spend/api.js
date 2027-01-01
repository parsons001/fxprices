import { fetchJson } from "../../shared/http.js";

export function fetchSpendData({ sourceCurrency, currency }, now = new Date()) {
  const [year, month, day] = now.toISOString().slice(0, 10).split("-");
  const date = `${month}/${day}/${year}`;
  const params = new URLSearchParams({
    amount: "100",
    fee: "0",
    utcConvertedDate: date,
    exchangedate: date,
    fromCurr: currency,
    toCurr: sourceCurrency,
  });
  return fetchJson(`https://www.visa.co.uk/cmsapi/fx/rates/?${params}`, {
    headers: {
      Referer:
        "https://www.visa.co.uk/support/consumer/travel-support/exchange-rate-calculator.html",
    },
  });
}
