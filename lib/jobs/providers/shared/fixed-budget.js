export function fixedBudgetQuote(amountGbp, feeGbp, rate, targetDecimals = 2) {
  if (
    ![amountGbp, feeGbp, rate].every(Number.isFinite) ||
    amountGbp <= 0 ||
    feeGbp < 0 ||
    feeGbp > amountGbp ||
    rate <= 0
  ) {
    throw new Error("Invalid fixed-budget quote");
  }
  const scale = 10 ** targetDecimals;
  return {
    sourceAmount: amountGbp,
    receivedAmount: Math.round((amountGbp - feeGbp) * rate * scale) / scale,
  };
}
