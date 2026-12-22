import { currencyFractionDigits } from "../../../../utils/format.js";
import { fetchJson } from "../../shared/http.js";

const MAX_BUDGET_ADJUSTMENTS = 4;

function responseError(status, fallback) {
  return new Error(
    status && Number.isFinite(status.status) && status.status !== 0
      ? JSON.stringify(status)
      : fallback,
  );
}

function hasQuoteLimits(quote, bank) {
  return (
    Number.isFinite(quote.min_amount) &&
    Number.isFinite(quote.max_amount) &&
    Number.isFinite(bank.max_payout) &&
    Number.isFinite(quote.send_amount) &&
    Number.isFinite(quote.receive_amount) &&
    quote.send_amount > 0 &&
    quote.min_amount >= 0 &&
    quote.max_amount >= quote.min_amount &&
    quote.receive_amount > 0
  );
}

function isWithinQuoteLimits(quote, bank) {
  return (
    quote.send_amount >= quote.min_amount &&
    quote.send_amount <= quote.max_amount &&
    quote.receive_amount <= bank.max_payout
  );
}

export async function fetchSendData({
  amount,
  currency,
  sourceCurrency,
  senderCountry,
  recipientCountry,
}) {
  const unit = 10 ** currencyFractionDigits(sourceCurrency);
  const budgetUnits = Math.round(amount * unit);
  if (
    !Number.isSafeInteger(budgetUnits) ||
    budgetUnits <= 0 ||
    Math.abs(budgetUnits / unit - amount) > 1e-8
  )
    throw new Error("Western Union selected budget is invalid");
  let sendAmountUnits = budgetUnits;

  for (let attempt = 0; attempt < MAX_BUDGET_ADJUSTMENTS; attempt++) {
    const response = await fetchJson(
      "https://www.westernunion.com/wuconnect/prices/catalog",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          header_request: { version: "0.5", request_type: "PRICECATALOG" },
          sender: {
            client: "WUCOM",
            channel: "WWEB",
            cty_iso2_ext: senderCountry,
            curr_iso3: sourceCurrency,
            funds_in: "*",
            send_amount: sendAmountUnits / unit,
            air_requested: "Y",
            ...(senderCountry === "GB"
              ? { efl_type: "STATE", efl_value: "EN" }
              : {}),
          },
          receiver: {
            curr_iso3: currency,
            cty_iso2_ext: recipientCountry,
            cty_iso2: recipientCountry,
          },
        }),
      },
    );
    const status = response.response_status;
    const payoutWarning = status?.status === 1 && status.code === "P0039";
    if (status?.status !== 0 && !payoutWarning)
      throw responseError(status, "Western Union returned an invalid response");
    if (
      response.sender?.cty_iso2_ext !== senderCountry ||
      response.sender?.curr_iso3 !== sourceCurrency ||
      response.receiver?.cty_iso2_ext !== recipientCountry ||
      response.receiver?.curr_iso3 !== currency
    )
      throw new Error(
        "Western Union quote corridor does not match the request",
      );
    const bank = response.services_groups?.find(
      (service) => service.service === "500" && service.fund_out === "500",
    );
    const bankPayment = bank?.pay_groups?.find(
      (payment) => payment.fund_in === "PA",
    );
    const cardPayment = bank?.pay_groups?.find(
      (payment) => payment.fund_in === "CC",
    );
    let quote = bankPayment ?? cardPayment;
    if (
      payoutWarning &&
      bankPayment &&
      cardPayment &&
      hasQuoteLimits(bankPayment, bank) &&
      Math.round(bankPayment.send_amount * unit) === sendAmountUnits &&
      !isWithinQuoteLimits(bankPayment, bank)
    )
      quote = cardPayment;
    if (!quote)
      throw responseError(
        status,
        "Western Union returned no bank transfer or card payment quote for this amount",
      );
    const { send_amount: sent, gross_amount: charge, gross_fee: fee } = quote;
    if (
      ![sent, charge, fee].every(Number.isFinite) ||
      sent <= 0 ||
      charge <= 0 ||
      fee < 0 ||
      Math.round(sent * unit) !== sendAmountUnits ||
      Math.round(charge * unit) !==
        Math.round(sent * unit) + Math.round(fee * unit)
    )
      throw new Error("Western Union total charge unavailable");
    if (
      payoutWarning &&
      (!hasQuoteLimits(quote, bank) || !isWithinQuoteLimits(quote, bank))
    )
      throw responseError(
        status,
        "Western Union bank transfer exceeds available limits",
      );
    if (Math.round(charge * unit) === budgetUnits) return quote;

    sendAmountUnits = budgetUnits - Math.round(fee * unit);
    if (sendAmountUnits <= 0)
      throw new Error("Western Union fee exceeds the selected budget");
  }

  throw new Error(
    "Western Union could not match the selected budget including fees",
  );
}
