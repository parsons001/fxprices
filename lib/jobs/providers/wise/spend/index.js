import { fetchConversionData } from "../conversion/api.js";

const runs = new WeakMap();

export async function fetchSpend(context, settings) {
  const { senderCountry, sourceCurrency, currency } = context;
  let rates = runs.get(settings);
  if (!rates) {
    rates = new Map();
    runs.set(settings, rates);
  }
  const key = `${senderCountry}:${sourceCurrency}:${currency}`;
  if (!rates.has(key)) {
    rates.set(
      key,
      Promise.resolve().then(async () => {
        if (sourceCurrency === currency) return { rate: 1 };
        const data = await fetchConversionData({ ...context, amount: 100 });
        const quote =
          Array.isArray(data) &&
          data.find(
            (entry) =>
              entry.payInMethod === "BALANCE" &&
              entry.payOutMethod === "BALANCE" &&
              entry.sourceCcy === sourceCurrency &&
              entry.targetCcy === currency,
          );
        const midRate =
          typeof quote?.midRate === "string"
            ? Number(quote.midRate.replaceAll(",", ""))
            : quote?.midRate;
        if (!Number.isFinite(midRate) || midRate <= 0)
          throw new Error("Wise mid-market rate unavailable");
        return { rate: midRate };
      }),
    );
  }
  const { rate } = await rates.get(key);
  return [
    {
      provider: "Wise",
      rate,
      sourceAmount: context.amount,
      receivedAmount: context.amount * rate,
    },
  ];
}
