export function paymentFeeForQuote(quote) {
  return Number.isFinite(quote.transferFee) ? quote.transferFee : null;
}

export function variableFeeForQuote(quote) {
  return Number.isFinite(quote.exchangeFee) ? quote.exchangeFee : null;
}
