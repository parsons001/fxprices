import { currencyFractionDigits } from "../../../../utils/format.js";
import { fixedBudgetQuote } from "../../shared/fixed-budget.js";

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
  return [
    {
      provider: "LemFi",
      rate,
      calculated: true,
      estimated: true,
      ...fixedBudgetQuote(amount, 0, rate, currencyFractionDigits(currency)),
    },
  ];
}
