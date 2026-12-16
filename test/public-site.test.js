import test from "node:test";
import assert from "node:assert/strict";
import { findPublicPair, supportedPublicAmount } from "../lib/public-site.js";

const pairs = [
  { slug: "gbp-eur", sourceCurrency: "GBP", currency: "EUR" },
  { slug: "usd-jpy", sourceCurrency: "USD", currency: "JPY" },
];

test("public pair lookup accepts configured codes and rejects unsupported slugs", () => {
  assert.equal(findPublicPair(pairs, "GBP-EUR"), pairs[0]);
  assert.equal(findPublicPair(pairs, "gbp-usd"), null);
  assert.equal(findPublicPair(pairs, "gbp-eur/../../admin"), null);
});

test("public calculator only selects a configured quote amount", () => {
  assert.equal(supportedPublicAmount("500", [100, 500, 1000]), 500);
  assert.equal(supportedPublicAmount("999", [100, 500, 1000]), 100);
  assert.equal(supportedPublicAmount("invalid", []), null);
});
