export function cardMarkup(rate, midMarketRate) {
  return Number.isFinite(rate) &&
    Number.isFinite(midMarketRate) &&
    midMarketRate > 0
    ? (rate / midMarketRate - 1) * 100
    : null;
}
