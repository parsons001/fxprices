export function spendRate(data, { sourceCurrency, currency }) {
  const result = data?.data;
  if (
    result?.transCurr !== sourceCurrency ||
    result?.crdhldBillCurr !== currency
  )
    throw new Error("Mastercard returned an unexpected currency pair");
  const rate = Number(String(result.conversionRate).replaceAll(",", ""));
  if (!Number.isFinite(rate) || rate <= 0)
    throw new Error("Mastercard rate unavailable");
  return { rate, rateDate: result.fxDate };
}
