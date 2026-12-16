import { test } from "node:test";
import assert from "node:assert/strict";
import {
  paymentFeeForQuote,
  variableFeeForQuote,
} from "../lib/quotes/additional-fees.js";

test("Fee details use saved components, including zero and missing values", () => {
  assert.equal(paymentFeeForQuote({ transferFee: 0.4 }), 0.4);
  assert.equal(paymentFeeForQuote({ transferFee: 0 }), 0);
  assert.equal(paymentFeeForQuote({ transferFee: null }), null);
  assert.equal(variableFeeForQuote({ exchangeFee: 0.5 }), 0.5);
  assert.equal(variableFeeForQuote({ exchangeFee: 0 }), 0);
  assert.equal(variableFeeForQuote({ exchangeFee: null }), null);
});
