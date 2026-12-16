import test from "node:test";
import assert from "node:assert/strict";
import { findPublicSendMarket } from "../lib/public-site.js";

const markets = [
  {
    value: "GB|GBP|EUR",
    senderCountry: "GB",
    sourceCurrency: "GBP",
    currency: "EUR",
  },
  {
    value: "IE|EUR|EUR",
    senderCountry: "IE",
    sourceCurrency: "EUR",
    currency: "EUR",
  },
];

test("public send market lookup requires an exact configured route", () => {
  assert.equal(findPublicSendMarket(markets, "GB|GBP|EUR"), markets[0]);
  assert.equal(findPublicSendMarket(markets, "IE|EUR|EUR"), markets[1]);
  assert.equal(findPublicSendMarket(markets, "GB|GBP|CHF"), null);
  assert.equal(findPublicSendMarket(markets, ["GB|GBP|EUR"]), null);
});
