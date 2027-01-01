import { test } from "node:test";
import assert from "node:assert/strict";
import { MongoClient } from "mongodb";
import { getDatabase } from "../lib/db/mongodb.js";

test("MongoDB disables retryable writes without deprecated timeout options", async (t) => {
  const previous = process.env.MONGODB_URI;
  process.env.MONGODB_URI = "mongodb://localhost:27017/?retryWrites=true";
  t.after(() => {
    if (previous === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = previous;
  });
  let client;
  const warnings = [];
  const emitWarning = process.emitWarning;
  t.mock.method(process, "emitWarning", function (warning, ...args) {
    warnings.push(String(warning));
    return emitWarning.call(this, warning, ...args);
  });
  t.mock.method(MongoClient.prototype, "connect", async function () {
    client = this;
    assert.equal(this.options.retryWrites, false);
    return this;
  });
  await getDatabase();
  assert.ok(client);
  assert.equal(
    warnings.some((warning) => warning.includes("timeoutMS")),
    false,
  );
  await client.close();
});
