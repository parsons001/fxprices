import { fetchConversionJson } from "../../shared/http.js";
import { currencyFractionDigits } from "../../../../utils/format.js";
export function fetchConversionData({
  amount,
  currency,
  sourceCurrency,
  senderCountry,
}) {
  const revParams = new URLSearchParams({
    amount: String(
      Math.round(amount * 10 ** currencyFractionDigits(sourceCurrency)),
    ),
    country: senderCountry,
    fromCurrency: sourceCurrency,
    isRecipientAmount: "false",
    toCurrency: currency,
  });
  return fetchConversionJson(
    `https://www.revolut.com/api/exchange/quote?${revParams}`,
  );
}
