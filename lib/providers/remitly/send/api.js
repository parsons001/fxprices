import { fetchJson } from "../../shared/http.js";

const COUNTRY_ISO3 = {
  GB: "GBR",
  IE: "IRL",
  AE: "ARE",
  AU: "AUS",
  CA: "CAN",
  ES: "ESP",
  US: "USA",
  PL: "POL",
  RO: "ROU",
  CH: "CHE",
  ZA: "ZAF",
  IN: "IND",
  PH: "PHL",
  BD: "BGD",
  PK: "PAK",
  JP: "JPN",
};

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
  const remitlyInput = {
    corridor: {
      source: COUNTRY_ISO3[senderCountry],
      target: COUNTRY_ISO3[recipientCountry],
    },
    cross: {
      sourceCurrency: { alpha3: sourceCurrency },
      targetCurrency: { alpha3: currency },
    },
    amount: String(amount),
    anchor: "SEND",
    purpose: "MARKETING_CALCULATOR",
    explicitCustomerSegment: "STANDARD",
    strictPromo: true,
    payOutMethod: "BANK_DEPOSIT",
  };
  const data = await fetchJson("https://api.remitly.com/graphql-public", {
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
  if (data.errors?.length)
    throw new Error(data.errors[0].message ?? "Remitly quote unavailable");
  return data.data;
}
