import { test } from "node:test";
import assert from "node:assert/strict";
import { providerSnapshotViews } from "../lib/quotes/provider-snapshots.js";

function snapshot(
  id,
  provider,
  minute,
  { failed = false, runId = "run-a" } = {},
) {
  return {
    _id: id,
    provider,
    runId,
    senderCountry: "GB",
    sourceCurrency: "GBP",
    currency: "EUR",
    amount: 100,
    fetchedAt: new Date(`2026-12-14T12:${String(minute).padStart(2, "0")}:00Z`),
    quotes: failed
      ? []
      : [
          {
            provider,
            plan: null,
            rate: 1.2,
            sourceAmount: 100,
            targetAmount: 119,
            displayedFee: 1,
            transferFee: null,
            exchangeFee: null,
          },
        ],
    quoteEstimates: [],
    errors: failed ? [{ provider, message: "HTTP 403" }] : [],
  };
}

test("latest view preserves other providers when a newer independent snapshot arrives", () => {
  const views = providerSnapshotViews([
    snapshot("wise", "Wise", 0),
    snapshot("revolut", "Revolut", 1),
  ]);
  assert.equal(views.length, 1);
  assert.deepEqual(views[0].quotes.map((quote) => quote.provider).sort(), [
    "Revolut",
    "Wise",
  ]);
  assert.equal(views[0].midMarketRate, 1.2);
  assert.equal(views[0].providerFetchedAt.Wise, "2026-12-14T12:00:00.000Z");
});

test("failed provider replaces only its own older result, leaving successful siblings visible", () => {
  const view = providerSnapshotViews([
    snapshot("wise", "Wise", 0),
    snapshot("old-revolut", "Revolut", 0),
    snapshot("failed-revolut", "Revolut", 2, { failed: true }),
  ])[0];
  assert.deepEqual(
    view.quotes.map((quote) => quote.provider),
    ["Wise"],
  );
  assert.equal(view.errors[0].provider, "Revolut");
});

test("a provider is visible immediately even if Wise has not completed", () => {
  const view = providerSnapshotViews([snapshot("revolut", "Revolut", 0)])[0];
  assert.equal(view.quotes[0].provider, "Revolut");
  assert.equal(view.midMarketRate, null);
});

test("read views retain provider estimate metadata", () => {
  const revolut = snapshot("revolut", "Revolut", 1);
  revolut.quotes[0].plan = "PLUS";
  revolut.quoteEstimates = [
    { provider: "Revolut", plan: "PLUS", estimated: true },
  ];
  const wise = snapshot("wise", "Wise", 0);
  wise.schemaVersion = 2;
  wise.quotes = [
    {
      provider: "Wise",
      plan: null,
      rate: 1.2,
      displayedFee: 1,
      sourceAmount: 100,
      targetAmount: 119,
      transferFee: null,
      exchangeFee: null,
    },
  ];
  const view = providerSnapshotViews([wise, revolut])[0];
  assert.deepEqual(view.quoteEstimates, [
    { provider: "Revolut", plan: "PLUS", estimated: true },
  ]);
  assert.ok(view.quotes.every((quote) => Object.keys(quote).length === 8));
  assert.equal(
    view.quotes.find((quote) => quote.provider === "Revolut").targetAmount,
    119,
  );
});

test("read views omit legacy LemFi and Western Union estimate labels", () => {
  const documents = ["LemFi", "Western Union", "Revolut"].map((provider) => {
    const document = snapshot(provider, provider, 0);
    document.quoteEstimates = [{ provider, plan: null, estimated: true }];
    return document;
  });
  const [view] = providerSnapshotViews(documents);
  assert.deepEqual(view.quoteEstimates, [
    { provider: "Revolut", plan: null, estimated: true },
  ]);
  assert.equal(view.quotes.length, 3);
});

test("migrated provider snapshots sharing a group remain together in history", () => {
  const grouped = snapshot("grouped", "Wise", 0);
  delete grouped.runId;
  const view = providerSnapshotViews(
    [
      {
        ...grouped,
        _id: "grouped-wise",
        snapshotGroupId: "grouped",
        provider: "Wise",
      },
      {
        ...grouped,
        _id: "grouped-revolut",
        snapshotGroupId: "grouped",
        provider: "Revolut",
        quotes: [
          {
            provider: "Revolut",
            plan: "STANDARD",
            rate: 1.2,
            sourceAmount: 100,
            targetAmount: 119,
            displayedFee: 1,
            transferFee: null,
            exchangeFee: null,
          },
        ],
      },
    ],
    { history: true },
  );
  assert.equal(view.length, 1);
  assert.deepEqual(
    view[0].quotes.map((quote) => quote.provider),
    ["Wise", "Revolut"],
  );
  assert.equal("snapshotGroupId" in view[0], false);
});

test("history keeps separate runs and nearest views respect distance before recency", () => {
  const first = snapshot("first", "Wise", 1);
  const second = snapshot("second", "Wise", 5, { runId: "run-b" });
  assert.equal(
    providerSnapshotViews([first, second], { history: true }).length,
    2,
  );
  const view = providerSnapshotViews([
    { ...first, distanceFromTarget: 10 },
    { ...second, distanceFromTarget: 100 },
  ])[0];
  assert.equal(view.providerFetchedAt.Wise, "2026-12-14T12:01:00.000Z");
});
