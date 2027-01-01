export function spendRate(data, { sourceCurrency, currency }) {
  const result = data?.originalValues;
  if (
    data?.status !== "success" ||
    result?.fromCurrency !== sourceCurrency ||
    result?.toCurrency !== currency
  )
    throw new Error("Visa returned an unexpected currency pair");
  const rate = Number(String(result.fxRateVisa).replaceAll(",", ""));
  if (!Number.isFinite(rate) || rate <= 0)
    throw new Error("Visa rate unavailable");
  return {
    rate,
    rateDate: Number.isFinite(result.asOfDate)
      ? new Date(result.asOfDate * 1000).toISOString().slice(0, 10)
      : data.conversionInputDate,
  };
}
