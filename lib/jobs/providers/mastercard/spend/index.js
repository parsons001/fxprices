import { fetchSpendData } from "./api.js";
import { spendRate } from "./pricing.js";

const runs = new WeakMap();

export async function fetchSpend(context, settings) {
  const { sourceCurrency, currency } = context;
  let rates = runs.get(settings);
  if (!rates) {
    rates = new Map();
    runs.set(settings, rates);
  }
  const key = `${sourceCurrency}:${currency}`;
  if (!rates.has(key)) {
    rates.set(
      key,
      Promise.resolve().then(async () =>
        sourceCurrency === currency
          ? { rate: 1, rateDate: new Date().toISOString().slice(0, 10) }
          : spendRate(await fetchSpendData(context), context),
      ),
    );
  }
  const { rate, rateDate } = await rates.get(key);
  return [
    {
      provider: "Mastercard",
      rate,
      sourceAmount: context.amount,
      receivedAmount: context.amount * rate,
      ...(rateDate ? { rateDate } : {}),
    },
  ];
}
