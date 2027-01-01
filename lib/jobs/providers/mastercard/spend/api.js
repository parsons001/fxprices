import { fetchJson } from "../../shared/http.js";

export function fetchSpendData({ sourceCurrency, currency }, now = new Date()) {
  const params = new URLSearchParams({
    exchange_date: now.toISOString().slice(0, 10),
    transaction_currency: sourceCurrency,
    cardholder_billing_currency: currency,
    bank_fee: "0",
    transaction_amount: "100",
  });
  return fetchJson(
    `https://www.mastercard.com/marketingservices/public/mccom-services/currency-conversions/conversion-rates?${params}`,
  );
}
