import { fetchJson } from "../../shared/http.js";
import { currencyFractionDigits } from "../../../../utils/format.js";
export function fetchSendData({
  amount,
  currency,
  sourceCurrency,
  senderCountry,
  recipientCountry,
}) {
  const revolutParams = new URLSearchParams({
    amount: String(
      Math.round(amount * 10 ** currencyFractionDigits(sourceCurrency)),
    ),
    isRecipientAmount: "false",
    recipientCountry,
    recipientCurrency: currency,
    senderCountry,
    senderCurrency: sourceCurrency,
    localeCode: "en",
    locale: "en-GB",
  });
  return fetchJson(
    `https://www.revolut.com/api/remittance/routes?${revolutParams}`,
  );
}
