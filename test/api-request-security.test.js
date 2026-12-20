import { test } from "node:test";
import assert from "node:assert/strict";
import { withApiAdminSession, withApiSession } from "../lib/api/session.js";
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

test("admin API session checks return JSON errors and pass the session to handlers", async (t) => {
  const request = new Request("https://example.com");
  const context = { params: Promise.resolve({ userId: "2" }) };
  const handler = (receivedRequest, session, receivedContext) => {
    assert.equal(receivedRequest, request);
    assert.equal(session.user.id, "1");
    assert.equal(receivedContext, context);
    return Response.json({ ok: true });
  };
  for (const [session, status, message] of [
    [null, 401, "Authentication required."],
    [{ user: { role: "standard" } }, 403, "Admin access required."],
  ]) {
    const response = await withApiAdminSession(handler, async () => session)(
      request,
      context,
    );
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), { error: message });
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
  t.mock.method(console, "error", () => {});
  const failed = await withApiAdminSession(handler, async () => {
    throw new Error("private auth details");
  })(request, context);
  assert.equal(failed.status, 503);
  assert.deepEqual(await failed.json(), {
    error: "Authentication is temporarily unavailable.",
  });
  const success = await withApiAdminSession(handler, async () => ({
    user: { id: "1", role: "admin" },
  }))(request, context);
  assert.equal(success.status, 200);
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
