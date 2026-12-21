export function sendQuotes(data, { amount }) {
  const {
    fx_rate: rate,
    gross_fee: fee,
    receive_amount: receivedAmount,
  } = data;
  if (
    !Number.isFinite(rate) ||
    rate <= 0 ||
    !Number.isFinite(fee) ||
    fee < 0 ||
    !Number.isFinite(receivedAmount) ||
    receivedAmount <= 0
  )
    throw new Error("Western Union bank-deposit quote unavailable");
  return [
    {
      provider: "Western Union",
      rate,
      feeGbp: fee,
      transferFeeGbp: fee,
      sourceAmount: amount,
      receivedAmount,
      estimated: true,
    },
  ];
}
