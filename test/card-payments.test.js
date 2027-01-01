import { test } from "node:test";
import assert from "node:assert/strict";
import { spendRate as visaRate } from "../lib/jobs/providers/visa/spend/pricing.js";
import { spendRate as mastercardRate } from "../lib/jobs/providers/mastercard/spend/pricing.js";
import { updateSpend } from "../lib/quotes/update-spend.js";
import { cardMarkup } from "../lib/quotes/card-comparison.js";
import { resolveQuoteFilters } from "../lib/quotes/quote-filters.js";
import { createSavedQuotesHandler } from "../lib/api/saved-quotes-handler.js";
import { snapshotDocument } from "../lib/quotes/quote-schema.js";
import { providerSnapshotViews } from "../lib/quotes/provider-snapshots.js";
import { providerRequests } from "../lib/jobs/quote-plan.js";
import { createQuoteWorker } from "../lib/jobs/quote-worker.js";

const cardSettings = () => ({
  amounts: [100, 500],
  convertCurrencyPairs: { GB: [{ sourceCurrency: "GBP", currency: "EUR" }] },
  internationalPaymentsCurrencyPairs: {
    GB: [{ sourceCurrency: "GBP", currency: "USD", destinationCountry: "US" }],
  },
  cardCurrencyPairs: { GB: [{ sourceCurrency: "USD", currency: "GBP" }] },
});
const context = { senderCountry: "GB", sourceCurrency: "USD", currency: "GBP" };
const visa = {
  status: "success",
  conversionInputDate: "01/01/2027",
  originalValues: {
    fromCurrency: "USD",
    toCurrency: "GBP",
    fxRateVisa: "0.7900758472",
  },
};
const mastercard = {
  data: {
    transCurr: "USD",
    crdhldBillCurr: "GBP",
    fxDate: "2027-01-01",
    conversionRate: "0.7900760",
  },
};

test("card comparisons use billing currency and the mid-market rate", () => {
  assert.ok(Math.abs(cardMarkup(0.79, 0.78) - 1.28205128) < 0.000001);
  assert.equal(cardMarkup(0.79, null), null);
});

test("spend filters and saved history use card pairs and selected amount", async () => {
  const settings = cardSettings();
  const filters = resolveQuoteFilters(
    {
      sourceCurrency: "USD",
      currency: "GBP",
      amount: "500",
      providers: "Visa",
    },
    settings,
    "spend",
  );
  assert.deepEqual(filters.selectedProviders, ["Visa"]);
  assert.equal(filters.sourceCurrency, "USD");
  assert.equal(filters.selectedCurrency, "GBP");
  assert.equal(filters.selectedAmount, "500");
  let match;
  const store = {
    history: async (value) => {
      match = value;
      return [
        {
          ...context,
          amount: 500,
          quotes: [{ provider: "Visa", targetAmount: 395 }],
        },
      ];
    },
  };
  const handler = createSavedQuotesHandler(
    store,
    async () => settings,
    "spend",
    async () => ({ user: { id: "user" } }),
  );
  const response = await handler(
    new Request(
      "http://localhost/api/spend?senderCountry=GB&sourceCurrency=USD&currency=GBP&amount=500&days=7",
    ),
  );
  assert.equal(response.status, 200);
  assert.equal(match.sourceCurrency, "USD");
  assert.equal(match.currency, "GBP");
  const { snapshots } = await response.json();
  assert.equal(snapshots[0].amount, 500);
  assert.equal(snapshots[0].quotes[0].targetAmount, 395);
  const invalid = await handler(
    new Request(
      "http://localhost/api/spend?senderCountry=GB&sourceCurrency=USD&currency=EUR&amount=500&days=7",
    ),
  );
  assert.equal(invalid.status, 400);
});

test("spend planner limits schemes to configured card markets and respects exclusions", () => {
  const settings = cardSettings();
  settings.quoteExclusions = [
    { provider: "Visa", amount: 500, sourceCurrency: "USD", currency: "GBP" },
  ];
  assert.deepEqual(
    providerRequests("Visa", ["GB"], settings).map(({ mode, amount }) => [
      mode,
      amount,
    ]),
    [["spend", 100]],
  );
  assert.deepEqual(
    providerRequests("Mastercard", ["GB"], settings).map(({ mode }) => mode),
    ["spend", "spend"],
  );
  assert.deepEqual(
    providerRequests("Wise", ["GB"], settings).map(({ mode }) => mode),
    ["convert", "convert", "send", "send", "spend", "spend"],
  );
  assert.ok(
    providerRequests("Revolut", ["GB"], settings).every(
      ({ mode }) => mode !== "spend",
    ),
  );
});

test("scheme responses quote transaction currency to billing currency", () => {
  assert.equal(visaRate(visa, context).rate, 0.7900758472);
  assert.equal(mastercardRate(mastercard, context).rate, 0.790076);
  assert.throws(
    () => visaRate(visa, { sourceCurrency: "GBP", currency: "USD" }),
    /unexpected currency pair/,
  );
  assert.throws(
    () =>
      mastercardRate(
        { data: { ...mastercard.data, conversionRate: "0" } },
        context,
      ),
    /unavailable/,
  );
});

test("spend providers cache each pair per run, preserve dates and report failures", async (t) => {
  const urls = [];
  let visaHeaders;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    urls.push(new URL(url));
    if (url.includes("visa.co.uk")) {
      visaHeaders = options.headers;
      return Response.json(visa);
    }
    if (url.includes("mastercard.com"))
      return new Response("denied", { status: 403 });
    return Response.json([
      {
        payInMethod: "BALANCE",
        payOutMethod: "BALANCE",
        sourceCcy: "USD",
        targetCcy: "GBP",
        midRate: 0.79,
      },
    ]);
  });
  const settings = cardSettings();
  const [first, second] = await Promise.all(
    [100, 500].map((amount) => updateSpend({ ...context, amount, settings })),
  );
  assert.equal(urls.length, 3);
  assert.equal(
    first.quotes.find((quote) => quote.provider === "Visa").receivedAmount,
    100 * 0.7900758472,
  );
  assert.equal(
    second.quotes.find((quote) => quote.provider === "Visa").receivedAmount,
    500 * 0.7900758472,
  );
  assert.equal(
    first.quotes.find((quote) => quote.provider === "Wise").rate,
    0.79,
  );
  assert.equal(first.errors[0].provider, "Mastercard");
  assert.equal(second.errors[0].httpStatus, 403);
  const visaUrl = urls.find((url) => url.hostname === "www.visa.co.uk");
  assert.equal(visaUrl.searchParams.get("fromCurr"), "GBP");
  assert.equal(visaUrl.searchParams.get("toCurr"), "USD");
  assert.equal(
    visaHeaders.Referer,
    "https://www.visa.co.uk/support/consumer/travel-support/exchange-rate-calculator.html",
  );
  const mcUrl = urls.find((url) => url.hostname === "www.mastercard.com");
  assert.equal(mcUrl.searchParams.get("transaction_currency"), "USD");
  assert.equal(mcUrl.searchParams.get("cardholder_billing_currency"), "GBP");
  assert.equal(mcUrl.searchParams.get("bank_fee"), "0");

  const visaDoc = snapshotDocument({
    ...first,
    quotes: first.quotes.filter((quote) => quote.provider === "Visa"),
  });
  const wiseDoc = snapshotDocument({
    ...first,
    quotes: first.quotes.filter((quote) => quote.provider === "Wise"),
  });
  const [view] = providerSnapshotViews(
    [
      { ...visaDoc, _id: "visa", provider: "Visa", runId: "refresh" },
      { ...wiseDoc, _id: "wise", provider: "Wise", runId: "refresh" },
    ],
    { history: true },
  );
  assert.equal(view.midMarketRate, 0.79);
  assert.equal(
    view.quotes.find((quote) => quote.provider === "Visa").rateDate,
    "01/01/2027",
  );

  await updateSpend({
    ...context,
    amount: 100,
    settings: cardSettings(),
    providers: ["Visa"],
  });
  assert.equal(urls.length, 4);
});

test("Visa and Mastercard keep independent per-run rate caches", async (t) => {
  const calls = { Visa: 0, Mastercard: 0 };
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url.includes("visa.co.uk")) {
      calls.Visa++;
      return Response.json(visa);
    }
    if (url.includes("mastercard.com")) {
      calls.Mastercard++;
      return Response.json(mastercard);
    }
    assert.fail(`Unexpected request: ${url}`);
  });
  const settings = cardSettings();
  const providers = ["Visa", "Mastercard"];
  const results = await Promise.all(
    [100, 500].map((amount) =>
      updateSpend({ ...context, amount, settings, providers }),
    ),
  );
  assert.deepEqual(calls, { Visa: 1, Mastercard: 1 });
  for (const [index, amount] of [100, 500].entries()) {
    assert.equal(
      results[index].quotes.find((quote) => quote.provider === "Visa")
        .receivedAmount,
      amount * 0.7900758472,
    );
    assert.equal(
      results[index].quotes.find((quote) => quote.provider === "Mastercard")
        .receivedAmount,
      amount * 0.790076,
    );
  }
  await updateSpend({
    ...context,
    amount: 100,
    settings: cardSettings(),
    providers,
  });
  assert.deepEqual(calls, { Visa: 2, Mastercard: 2 });
});

test("same-currency card payments need no provider requests", async (t) => {
  t.mock.method(globalThis, "fetch", () =>
    assert.fail("Unexpected provider request"),
  );
  const settings = cardSettings();
  settings.cardCurrencyPairs.GB = [{ sourceCurrency: "GBP", currency: "GBP" }];
  const result = await updateSpend({
    senderCountry: "GB",
    sourceCurrency: "GBP",
    currency: "GBP",
    amount: 100,
    settings,
  });
  assert.deepEqual(
    result.quotes.map(({ rate }) => rate),
    [1, 1, 1],
  );
  assert.deepEqual(result.errors, []);
});

test("a Visa provider run persists spend quotes for the amount ladder", async (t) => {
  let requests = 0;
  t.mock.method(globalThis, "fetch", async () => {
    requests++;
    return Response.json(visa);
  });
  const run = {
    _id: "0123456789abcdef01234567",
    refreshId: "refresh",
    provider: "Visa",
    countries: ["GB"],
    configuration: cardSettings(),
    requestsPerSecond: 10,
    status: "queued",
  };
  const writes = [];
  const store = {
    run: async () => run,
    update: async (_, values) => Object.assign(run, values),
  };
  const database = async () => ({
    collection: (name) => ({
      bulkWrite: async (operations) => writes.push({ name, operations }),
    }),
  });
  const worker = createQuoteWorker({
    store,
    database,
    expectedProvider: "Visa",
    now: () => 0,
    sleep: async () => {},
  });
  await worker({ runId: run._id, provider: "Visa" });
  assert.equal(requests, 1);
  assert.equal(run.status, "success");
  assert.equal(run.quotesRetrieved, 2);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].name, "spend_snapshots");
  const snapshots = writes[0].operations.map(
    (operation) => operation.updateOne.update.$set,
  );
  assert.deepEqual(
    snapshots.map((snapshot) => snapshot.amount),
    [100, 500],
  );
  assert.equal(snapshots[0].quotes[0].rateDate, "01/01/2027");
  assert.equal(snapshots[1].quotes[0].targetAmount, 500 * 0.7900758472);
  assert.ok(snapshots.every((snapshot) => snapshot.runId === "refresh"));
});
