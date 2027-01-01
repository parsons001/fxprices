import { currencyFractionDigits } from "../../../../utils/format.js";

export function sendQuotes(response, { amount, sourceCurrency, currency }) {
  const data = response?.data;
  const digits = typeof data?.ID === "string" ? data.ID.replace(/\D/g, "") : "";
  const encodedRate = typeof data?.rate === "string" ? Number(data.rate) : NaN;
  const divisor = Number(digits);
  const rate = encodedRate / divisor;
  if (
    data?.exchange_from?.toUpperCase() !== sourceCurrency ||
    data?.exchange_to?.toUpperCase() !== currency ||
    !digits ||
    !Number.isFinite(divisor) ||
    divisor <= 0 ||
    !Number.isFinite(rate) ||
    rate <= 0
  )
    throw new Error("LemFi exchange rate unavailable");
  if (!Number.isFinite(amount) || amount <= 0)
    throw new Error("Invalid fixed-budget quote");
  const scale = 10 ** currencyFractionDigits(currency);
  return [
    {
      provider: "LemFi",
      rate,
      calculated: true,
      sourceAmount: amount,
      receivedAmount: Math.round(amount * rate * scale) / scale,
    },
  ];
}
