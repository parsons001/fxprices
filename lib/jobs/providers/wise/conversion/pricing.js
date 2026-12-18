export function conversionQuotes(data, { currency, sourceCurrency = "GBP" }) {
  const q =
    Array.isArray(data) &&
    data.find(
      (q) =>
        q.payInMethod === "BALANCE" &&
        q.payOutMethod === "BALANCE" &&
        q.sourceCcy === sourceCurrency &&
        q.targetCcy === currency,
    );
  if (
    !q ||
    ![q.midRate, q.targetAmount, q.total, q.sourceAmount].every(Number.isFinite)
  )
    throw new Error("Balance conversion quote unavailable");
  return [
    {
      provider: "Wise",
      option: "Balance to balance",
      rate: q.midRate,
      feeGbp: q.total,
      sourceAmount: q.sourceAmount,
      receivedAmount: q.targetAmount,
    },
  ];
}
