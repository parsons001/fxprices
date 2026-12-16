export function sendQuotes(data, { currency, sourceCurrency = "GBP" }) {
  const quote =
    Array.isArray(data) &&
    data.find(
      (q) =>
        q.payInMethod === "BALANCE" &&
        q.payOutMethod === "BANK_TRANSFER" &&
        q.sourceCcy === sourceCurrency &&
        q.targetCcy === currency,
    );
  if (
    !quote ||
    ![quote.midRate, quote.total, quote.sourceAmount, quote.targetAmount].every(
      Number.isFinite,
    )
  )
    throw new Error("Balance-to-bank quote unavailable");
  return [
    {
      provider: "Wise",
      option: "Balance to bank account",
      rate: quote.midRate,
      feeGbp: quote.total,
      variableFeeGbp: Number.isFinite(quote.variableFee)
        ? quote.variableFee
        : null,
      transferFeeGbp: Number.isFinite(quote.flatFee) ? quote.flatFee : null,
      sourceAmount: quote.sourceAmount,
      receivedAmount: quote.targetAmount,
    },
  ];
}
