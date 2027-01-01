import assert from "node:assert/strict";
import test from "node:test";
import { chartCsv } from "../lib/charts/chart-csv.js";

test("chart CSV identifies multi-currency accounts and source currency", () => {
  const csv = chartCsv({
    chartData: [{ dateKey: "2026-12-15", wise: 0.25 }],
    series: [{ key: "wise", label: "Wise" }],
    currency: "EUR",
    sourceCurrency: "USD",
    amount: 100,
    mode: "convert",
    hourly: false,
  });

  assert.match(csv, /"Page","Sending country","Source currency","Currency"/);
  assert.match(csv, /"Multi currency accounts","GB","USD","EUR","100"/);
});

test("chart CSV identifies international payments", () => {
  const csv = chartCsv({
    chartData: [{ dateKey: "2026-12-15", remitly: 0.5 }],
    series: [{ key: "remitly", label: "Remitly" }],
    currency: "EUR",
    sourceCurrency: "GBP",
    amount: 100,
    mode: "send",
    hourly: false,
  });

  assert.match(csv, /"International payments","GB","GBP","EUR","100"/);
});

test("chart CSV identifies international card payments", () => {
  const csv = chartCsv({
    chartData: [{ dateKey: "2027-01-01", visa: 0.1 }],
    series: [{ key: "visa", label: "Visa" }],
    currency: "GBP",
    sourceCurrency: "USD",
    amount: 100,
    mode: "spend",
    hourly: false,
  });
  assert.match(csv, /"International card payments","GB","USD","GBP","100"/);
});
