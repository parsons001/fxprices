import { currencyFractionDigits } from "../../../../utils/format.js";

function fixedBudgetQuote(amountGbp, feeGbp, rate, targetDecimals) {
  if (
    ![amountGbp, feeGbp, rate].every(Number.isFinite) ||
    amountGbp <= 0 ||
    feeGbp < 0 ||
    feeGbp > amountGbp ||
    rate <= 0
  )
    throw new Error("Invalid fixed-budget quote");
  const scale = 10 ** targetDecimals;
  return {
    sourceAmount: amountGbp,
    receivedAmount: Math.round((amountGbp - feeGbp) * rate * scale) / scale,
  };
}

export function conversionQuotes(
  q,
  { currency, amount, sourceCurrency = "GBP" },
) {
  if (
    !Number.isFinite(q.rate?.rate) ||
    !Number.isFinite(q.recipient?.amount) ||
    !q.plans?.length
  )
    throw new Error("Conversion quote unavailable");
  const liveQuotes = q.plans.map((plan) => {
    if (
      plan.fees?.total?.currency !== sourceCurrency ||
      plan.fees?.cost?.currency !== sourceCurrency ||
      ![plan.fees.total.amount, plan.fees.cost.amount].every(Number.isFinite)
    )
      throw new Error("Conversion fee details unavailable");
    return liveRevolutQuote(
      q,
      plan,
      currency,
      amount,
      currencyFractionDigits(currency),
      sourceCurrency,
    );
  });
  const standard = q.plans.find((plan) => plan.id === "STANDARD");
  if (!standard)
    throw new Error("Standard quote unavailable for plan estimates");
  const standardQuote = liveQuotes.find((quote) => quote.planId === "STANDARD");
  // Use Revolut's weekend fee when available; don't rely on the server's local day.
  const weekend =
    standardQuote?.weekend ??
    (typeof q.rate.weekend === "boolean" ? q.rate.weekend : false);
  const estimates = ["GBP", "EUR"].includes(sourceCurrency)
    ? estimatePaidPlans({
        sourceCurrency,
        targetCurrency: currency,
        amountGbp: amount,
        rate: q.rate.rate,
        targetDecimals: currencyFractionDigits(currency),
        weekend,
      })
    : [];
  return [
    ...liveQuotes,
    ...estimates.filter(
      (estimate) =>
        !liveQuotes.some((quote) => quote.planId === estimate.planId),
    ),
  ];
}

export function estimatePaidPlans({
  sourceCurrency = "GBP",
  targetCurrency,
  amountGbp,
  rate,
  weekend,
  usedAllowanceGbp = 0,
  targetDecimals = 2,
}) {
  if (
    !["GBP", "EUR"].includes(sourceCurrency) ||
    ![amountGbp, rate, usedAllowanceGbp].every(Number.isFinite) ||
    amountGbp <= 0 ||
    rate <= 0 ||
    usedAllowanceGbp < 0 ||
    typeof weekend !== "boolean"
  ) {
    throw new Error("Invalid plan estimate inputs");
  }
  const round = (value) => Math.round((value + Number.EPSILON) * 100) / 100;
  const sameCurrency = sourceCurrency === targetCurrency;
  return ["Plus", "Premium", "Metal", "Ultra"].map((name) => {
    const remainingAllowance = Math.max(0, 3000 - usedAllowanceGbp);
    const fairUsageFeeGbp =
      !sameCurrency && name === "Plus"
        ? round(Math.max(0, amountGbp - remainingAllowance) * 0.005)
        : 0;
    const weekendFeeGbp =
      !sameCurrency && name === "Plus" && weekend
        ? round(amountGbp * 0.005)
        : 0;
    const feeGbp = round(fairUsageFeeGbp + weekendFeeGbp);
    return {
      provider: "Revolut",
      planId: name.toUpperCase(),
      option: name,
      estimated: true,
      sourceCurrency,
      rate,
      feeGbp,
      ...fixedBudgetQuote(amountGbp, feeGbp, rate, targetDecimals),
      fairUsageFeeGbp,
      weekendFeeGbp,
      weekend,
      usedAllowanceGbp,
    };
  });
}

function apiFeeAmount(fee, currency) {
  const amount = Number.isFinite(fee?.amount)
    ? fee.amount
    : fee?.amount?.amount?.amount;
  const feeCurrency = fee?.currency ?? fee?.amount?.amount?.currency;
  return Number.isFinite(amount) && feeCurrency === currency
    ? amount / 100
    : null;
}

// Deduct the API fee from the budget before applying the quoted rate.
export function liveRevolutQuote(
  quote,
  plan,
  currency,
  amountGbp,
  targetDecimals = 2,
  sourceCurrency = "GBP",
) {
  if (
    quote.recipient?.currency !== currency ||
    plan.fees?.total?.currency !== sourceCurrency ||
    plan.fees?.cost?.currency !== sourceCurrency ||
    ![
      quote.recipient.amount,
      quote.rate?.rate,
      plan.fees.total.amount,
      plan.fees.cost.amount,
    ].every(Number.isFinite)
  ) {
    throw new Error("Conversion amount or currency unavailable");
  }
  const sameCurrency = sourceCurrency === currency;
  const feeGbp = sameCurrency ? 0 : plan.fees.total.amount / 100;
  const fairUsageFeeGbp = sameCurrency
    ? 0
    : apiFeeAmount(plan.fees.fx, sourceCurrency);
  const weekendFeeGbp = sameCurrency
    ? 0
    : apiFeeAmount(plan.fees.fxWeekend, sourceCurrency);
  return {
    provider: "Revolut",
    planId: plan.id,
    option: plan.name,
    estimated: false,
    calculated: true,
    rate: quote.rate.rate,
    feeGbp,
    fairUsageFeeGbp,
    weekendFeeGbp,
    weekend: weekendFeeGbp === null ? null : weekendFeeGbp > 0,
    usedAllowanceGbp: null,
    ...fixedBudgetQuote(amountGbp, feeGbp, quote.rate.rate, targetDecimals),
  };
}
