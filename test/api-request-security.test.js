import { test } from "node:test";
import assert from "node:assert/strict";
import { withApiSession } from "../lib/api/session.js";
import { validateJsonRequest } from "../lib/api/request-origin.js";

test("API session verification rejects missing sessions and reports auth failures", async (t) => {
  const handler = () => Response.json({ ok: true });
  const request = new Request("https://example.com");
  assert.equal(
    (await withApiSession(handler, async () => null)(request)).status,
    401,
  );
  assert.equal(
    (
      await withApiSession(handler, async () => ({ user: { id: "1" } }))(
        request,
      )
    ).status,
    200,
  );
  t.mock.method(console, "error", () => {});
  const failed = await withApiSession(handler, async () => {
    throw new Error("private auth details");
  })(request);
  assert.equal(failed.status, 503);
  assert.ok(!(await failed.text()).includes("private auth details"));
});

test("JSON changes require a trusted origin and content type", (t) => {
  const previous = process.env.BETTER_AUTH_URL;
  const previousTrustedOrigins = process.env.BETTER_AUTH_TRUSTED_ORIGINS;
  const previousNodeEnv = process.env.NODE_ENV;
  process.env.BETTER_AUTH_URL = "https://example.com";
  process.env.BETTER_AUTH_TRUSTED_ORIGINS = "https://preview.example.com";
  process.env.NODE_ENV = "development";
  t.after(() => {
    if (previous === undefined) delete process.env.BETTER_AUTH_URL;
    else process.env.BETTER_AUTH_URL = previous;
    if (previousTrustedOrigins === undefined)
      delete process.env.BETTER_AUTH_TRUSTED_ORIGINS;
    else process.env.BETTER_AUTH_TRUSTED_ORIGINS = previousTrustedOrigins;
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
  });
  const request = (origin, contentType) =>
    new Request("https://example.com/api", {
      method: "PATCH",
      headers: {
        ...(origin ? { origin } : {}),
        ...(contentType ? { "content-type": contentType } : {}),
      },
    });
  assert.equal(
    validateJsonRequest(request("https://example.com", "application/json")),
    null,
  );
  assert.equal(
    validateJsonRequest(
      request("https://preview.example.com", "application/json"),
    ),
    null,
  );
  assert.equal(
    validateJsonRequest(request("http://127.0.0.1:3000", "application/json")),
    null,
  );
  process.env.NODE_ENV = "production";
  assert.equal(
    validateJsonRequest(request("http://127.0.0.1:3000", "application/json"))
      .status,
    403,
  );
  assert.equal(
    validateJsonRequest(request("https://other.example", "application/json"))
      .status,
    403,
  );
  assert.equal(
    validateJsonRequest(request(null, "application/json")).status,
    403,
  );
  assert.equal(
    validateJsonRequest(request("https://example.com", "text/plain")).status,
    415,
  );
});
