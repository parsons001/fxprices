export function sendQuotes(data, { amount, sourceCurrency = "GBP" }) {
  const estimate = data?.remittanceEstimate?.selectionEstimate;
  const rate = Number(
    estimate?.exchangeRate?.promotionalExchangeRate ??
      estimate?.exchangeRate?.baseRate,
  );
  const fee = estimate?.feeBreakdown?.finalFeeAmount;
  const feeAmount = Number(fee?.amount);
  const receivedAmount = Number(
    estimate?.receiveAmountBreakdown?.totalReceiveAmount?.amount,
  );
  if (
    !estimate?.payOutMethod?.includes("BANK") ||
    !Number.isFinite(rate) ||
    !Number.isFinite(feeAmount) ||
    fee.currency !== sourceCurrency ||
    !Number.isFinite(receivedAmount)
  )
    throw new Error("Bank-deposit quote unavailable");
  return [
    {
      provider: "Remitly",
      rate,
      feeGbp: feeAmount,
      sourceAmount: amount,
      receivedAmount,
    },
  ];
}
