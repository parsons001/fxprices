import { fetchJson } from "../../shared/http.js";
import { alpha2ToAlpha3 } from "../../../../utils/country-codes.js";
import { currencyFractionDigits } from "../../../../utils/format.js";

const MAX_BUDGET_ADJUSTMENTS = 4;

const REMITLY_ESTIMATE_QUERY = `
  query MarketingCalculatorEstimate($input: RemittancePriceEstimateInput!) {
    remittanceEstimate(input: $input) {
      selectionEstimate {
        payOutMethod
        payInMethod
        exchangeRate { baseRate promotionalExchangeRate cappedPromotionalExchangeRateAmount { amount currency } }
        feeBreakdown { finalFeeAmount { amount currency } totalDiscountAmount { amount currency } }
        sendAmountBreakdown { totalSendAmount { amount currency } totalChargeAmount { amount currency } chargeAmountDiscount { amount currency } }
        receiveAmountBreakdown { totalReceiveAmount { amount currency } }
        taxes { type amount { amount currency } merchandising { name infoTitle infoBody } }
        vet { value }
      }
      payOutEstimates { estimates { payOutMethod merchandising { name } fee { finalFeeAmount { amount currency } totalDiscountAmount { amount currency } } } }
    }
  }
`;

export async function fetchSendData({
  amount,
  currency,
  sourceCurrency,
  senderCountry,
  recipientCountry,
}) {
  const fractionDigits = currencyFractionDigits(sourceCurrency);
  const sourceCountry = alpha2ToAlpha3(senderCountry);
  const targetCountry = alpha2ToAlpha3(recipientCountry);
  if (!sourceCountry || !targetCountry)
    throw new Error("Remitly country routing is unavailable for this quote");
  const unit = 10 ** fractionDigits;
  const budgetUnits = Math.round(amount * unit);
  let sendAmountUnits = budgetUnits;

  for (let attempt = 0; attempt < MAX_BUDGET_ADJUSTMENTS; attempt++) {
    const remitlyInput = {
      corridor: {
        source: sourceCountry,
        target: targetCountry,
      },
      cross: {
        sourceCurrency: { alpha3: sourceCurrency },
        targetCurrency: { alpha3: currency },
      },
      amount: (sendAmountUnits / unit).toFixed(fractionDigits),
      anchor: "SEND",
      purpose: "MARKETING_CALCULATOR",
      explicitCustomerSegment: "STANDARD",
      strictPromo: true,
      payOutMethod: "BANK_DEPOSIT",
    };
    const response = await fetchJson("https://api.remitly.com/graphql-public", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "*/*",
        "Accept-Language": "en",
        Origin: "https://www.remitly.com",
        Referer: "https://www.remitly.com/",
        "remittance-distro-id": "app_id_core",
        "remitly-deviceenvironmentid":
          "3RoCMKap1L0SGQGOsvJdLY0xjWytgrhpCivrKHCpNBezCSIqHimK8HrlFS827vdSWP5CTsnsNzZ8IhxWURjEWn6JbZGQZY46gRbp0s15seuD",
      },
      body: JSON.stringify({
        query: REMITLY_ESTIMATE_QUERY,
        variables: { input: remitlyInput },
      }),
    });
    if (response.errors?.length)
      throw new Error(
        response.errors[0].message ?? "Remitly quote unavailable",
      );

    const data = response.data;
    const estimate = data?.remittanceEstimate?.selectionEstimate;
    const charge = estimate?.sendAmountBreakdown?.totalChargeAmount;
    const sent = estimate?.sendAmountBreakdown?.totalSendAmount;
    const chargeAmount = Number(charge?.amount);
    const sentAmount = Number(sent?.amount);
    if (
      !Number.isFinite(chargeAmount) ||
      charge.currency !== sourceCurrency ||
      !Number.isFinite(sentAmount) ||
      sent.currency !== sourceCurrency
    )
      throw new Error("Remitly total charge unavailable");
    const chargeUnits = Math.round(chargeAmount * unit);
    if (chargeUnits === budgetUnits) return data;

    sendAmountUnits =
      budgetUnits - (chargeUnits - Math.round(sentAmount * unit));
    if (sendAmountUnits <= 0)
      throw new Error("Remitly fee exceeds the selected budget");
  }

  throw new Error("Remitly could not match the selected budget including fees");
}
