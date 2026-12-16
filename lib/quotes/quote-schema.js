function storedNumber(value, field) {
  if (value === undefined || value === null) return null;
  if (!Number.isFinite(value)) throw new Error(`Invalid quote ${field}`);
  return value;
}

function normalizeProviderQuote(quote) {
  if (!quote || typeof quote.provider !== "string" || !quote.provider)
    throw new Error("Invalid quote provider");
  return {
    provider: quote.provider,
    plan: quote.planId ?? null,
    rate: storedNumber(quote.rate, "rate"),
    displayedFee: storedNumber(quote.feeGbp, "displayedFee"),
    sourceAmount: storedNumber(quote.sourceAmount, "sourceAmount"),
    targetAmount: storedNumber(quote.receivedAmount, "targetAmount"),
    transferFee: storedNumber(
      quote.transferFeeGbp ??
        (quote.provider === "Remitly" ? quote.feeGbp : null),
      "transferFee",
    ),
    exchangeFee: storedNumber(quote.variableFeeGbp, "exchangeFee"),
  };
}

export function serializeProviderQuotes(providerQuotes) {
  const quotes = providerQuotes.map(normalizeProviderQuote);
  const quoteEstimates = providerQuotes.flatMap((quote, index) =>
    typeof quote.estimated === "boolean"
      ? [
          {
            provider: quotes[index].provider,
            plan: quotes[index].plan,
            estimated: quote.estimated,
          },
        ]
      : [],
  );
  return { quotes, quoteEstimates };
}
