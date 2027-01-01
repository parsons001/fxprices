import { currencyFractionDigits } from "../../../../utils/format.js";

// The corridor fee depends on the amount sent.
function feeTiers(schedule) {
  if (!schedule) return [{ fee: 0, minValue: 0 }];
  if (schedule.type === "tiered") return schedule.tiers;
  if (schedule.type === "standard" && !schedule.feePercent)
    return [{ fee: schedule.flatFee ?? 0, minValue: 0 }];
  throw new Error("TapTapSend fee schedule is unsupported");
}

export function sendQuotes(
  { rates, providerFees },
  { amount, currency, sourceCurrency, senderCountry, recipientCountry },
) {
  const corridor = rates?.availableCountries
    ?.find(
      (country) =>
        country.isoCountryCode === senderCountry &&
        country.currency === sourceCurrency,
    )
    ?.corridors.find(
      (candidate) =>
        candidate.isoCountryCode === recipientCountry &&
        candidate.currency === currency,
    );
  const rate = Number(corridor?.fxRate);
  if (!Number.isFinite(rate) || rate <= 0)
    throw new Error("TapTapSend exchange rate unavailable");

  // As on TapTapSend's calculator, the cheapest payout method's fee is added to the corridor fee.
  const payoutFees = (providerFees?.[senderCountry]?.[recipientCountry] ?? [])
    .filter((option) => option.currency === currency)
    .map((option) => Number(option.fee));
  const payoutFee = payoutFees.length ? Math.min(...payoutFees) : 0;

  const unit = 10 ** currencyFractionDigits(sourceCurrency);
  const budgetUnits = Math.round(amount * unit);
  const tiers = feeTiers(corridor.feeSchedule)
    .map((tier) => ({
      min: Math.round(Number(tier.minValue) * unit),
      fee: Math.round((Number(tier.fee) + payoutFee) * unit),
    }))
    .sort((a, b) => a.min - b.min);
  if (
    tiers.some(
      ({ min, fee }) => !Number.isFinite(min) || !(fee >= 0 && min >= 0),
    )
  )
    throw new Error("TapTapSend fee unavailable");

  // Find the largest amount that can be sent with its fee within the budget.
  let best = { sent: 0 };
  tiers.forEach(({ min, fee }, index) => {
    const sent = Math.min(
      budgetUnits - fee,
      (tiers[index + 1]?.min ?? Infinity) - 1,
    );
    if (sent >= min && sent > best.sent) best = { sent, fee };
  });
  if (!best.sent) throw new Error("TapTapSend fee exceeds the selected budget");

  const scale = 10 ** corridor.currencyScale;
  const fee = best.fee / unit;
  return [
    {
      provider: "TapTapSend",
      rate,
      feeGbp: fee,
      transferFeeGbp: fee,
      sourceAmount: amount,
      receivedAmount: Math.round((best.sent / unit) * rate * scale) / scale,
    },
  ];
}
