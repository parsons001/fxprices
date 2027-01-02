const CURRENCY_FRACTION_DIGITS = {
  BHD: 3,
  BIF: 0,
  CLP: 0,
  DJF: 0,
  GNF: 0,
  ISK: 0,
  JOD: 3,
  JPY: 0,
  KMF: 0,
  KRW: 0,
  KWD: 3,
  OMR: 3,
  PKR: 2,
  PYG: 0,
  RWF: 0,
  TND: 3,
  UGX: 0,
  VND: 0,
  VUV: 0,
  XAF: 0,
  XOF: 0,
  XPF: 0,
};

export const currencyFractionDigits = (currency) =>
  CURRENCY_FRACTION_DIGITS[currency] ?? 2;

export const money = (value, currency) => {
  if (!Number.isFinite(value)) return "—";
  const digits = currencyFractionDigits(currency);
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
};
export const formatRate = (value) =>
  Number.isFinite(value)
    ? value.toLocaleString("en-GB", {
        minimumFractionDigits: 4,
        maximumFractionDigits: 6,
      })
    : "—";
export const formatPct = (value, digits = 4) =>
  Number.isFinite(value)
    ? `${value < 0 ? "-" : "+"}${Math.abs(value).toFixed(digits)}%`
    : "—";
export function trueCost(markupPct, budget) {
  if (!Number.isFinite(markupPct) || !Number.isFinite(budget)) return null;
  return (markupPct / 100) * budget;
}
export const quoteLabel = (quote) => {
  const plan = quote.plan;
  const name = plan ? `${plan[0]}${plan.slice(1).toLowerCase()}` : "";
  const option = quote.provider === "Wise" || !name ? "" : ` - ${name}`;
  return `${quote.provider}${option}`;
};
export function markupFor(quote, midMarketRate) {
  const benchmark = quote.sourceAmount * midMarketRate;
  const targetAmount = quote.targetAmount;
  return Number.isFinite(benchmark) &&
    benchmark > 0 &&
    Number.isFinite(targetAmount)
    ? (1 - targetAmount / benchmark) * 100
    : null;
}
