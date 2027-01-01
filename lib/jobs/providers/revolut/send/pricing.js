import { currencyFractionDigits } from "../../../../utils/format.js";

export function sendQuotes(data, { currency, amount, sourceCurrency = "GBP" }) {
  const route = data.routes?.find((route) => route.id === "BANK");
  if (
    !route?.plans?.length ||
    data.rate?.from !== sourceCurrency ||
    data.rate?.to !== currency ||
    !Number.isFinite(data.rate.rate)
  )
    throw new Error("Bank-transfer quote unavailable");
  const scale = 10 ** currencyFractionDigits(currency);
  const sourceMinorUnit = 10 ** currencyFractionDigits(sourceCurrency);
  return route.plans.map((plan) => {
    if (
      plan.fees?.currency !== sourceCurrency ||
      !Number.isFinite(plan.fees.total)
    )
      throw new Error("Transfer fee details unavailable");
    const sameCurrency = sourceCurrency === currency;
    const fxFeeMinor = Number.isFinite(plan.fees.fx) ? plan.fees.fx : 0;
    const feeGbp =
      (plan.fees.total - (sameCurrency ? fxFeeMinor : 0)) / sourceMinorUnit;
    if (
      ![amount, feeGbp, data.rate.rate].every(Number.isFinite) ||
      amount <= 0 ||
      feeGbp < 0 ||
      feeGbp > amount ||
      data.rate.rate <= 0
    )
      throw new Error("Invalid fixed-budget quote");
    return {
      provider: "Revolut",
      planId: plan.id,
      option: plan.name,
      calculated: true,
      rate: data.rate.rate,
      feeGbp,
      sourceAmount: amount,
      receivedAmount:
        Math.round((amount - feeGbp) * data.rate.rate * scale) / scale,
      routeId: route.id,
      transferType: route.transferType ?? null,
      intermediaryFees: route.intermediaryFees ?? false,
      transferFeeGbp: Number.isFinite(plan.fees.transfer)
        ? plan.fees.transfer / sourceMinorUnit
        : null,
      variableFeeGbp: Number.isFinite(plan.fees.fx)
        ? plan.fees.fx / sourceMinorUnit
        : null,
      exchangeFeeGbp: sameCurrency
        ? 0
        : Number.isFinite(plan.fees.fx)
          ? plan.fees.fx / sourceMinorUnit
          : null,
    };
  });
}
