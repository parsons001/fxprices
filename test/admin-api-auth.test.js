import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { register } from "node:module";
import { fileURLToPath } from "node:url";

if (process.env.ADMIN_API_AUTH_TEST !== "1") {
  test("admin API routes share JSON authentication behavior", () => {
    execFileSync(
      process.execPath,
      ["--experimental-test-module-mocks", fileURLToPath(import.meta.url)],
      { env: { ...process.env, ADMIN_API_AUTH_TEST: "1" }, stdio: "pipe" },
    );
  });
} else {
  let session = null;
  let sessionError = false;
  let savedSettings;
  let roleUpdate;
  register(
    `data:text/javascript,${encodeURIComponent(`
      export function resolve(specifier, context, nextResolve) {
        if (specifier === "next/headers") specifier += ".js";
        return nextResolve(specifier, context);
      }
    `)}`,
    import.meta.url,
  );
  mock.module("next/headers.js", {
    namedExports: { headers: async () => new Headers() },
  });
  mock.module("../lib/auth.js", {
    namedExports: {
      getAuth: async () => ({
        api: {
          getSession: async () => {
            if (sessionError) throw new Error("private auth details");
            return session;
          },
          setRole: async (value) => {
            roleUpdate = value;
          },
        },
      }),
    },
  });
  mock.module("../lib/config/currencies.js", {
    namedExports: {
      getCurrencySettings: async () => ({ amounts: [100] }),
      parseCurrencySettings: () => {},
      saveCurrencySettings: async (settings, userId) => {
        savedSettings = { settings, userId };
        return settings;
      },
    },
  });
  mock.module("../lib/jobs/quote-queue.js", {
    namedExports: { enqueueProviderRun: async () => {} },
  });
  const settings = await import("../app/api/admin/settings/route.js");
  const users = await import("../app/api/admin/users/[userId]/route.js");
  const jobs = await import("../app/api/admin/provider-jobs/[runId]/route.js");
  const startJobs = await import("../app/api/admin/provider-jobs/route.js");
  const previousUrl = process.env.BETTER_AUTH_URL;
  process.env.BETTER_AUTH_URL = "https://example.test";
  const request = (method, body) =>
    new Request("https://example.test/api/admin", {
      method,
      headers: {
        origin: "https://example.test",
        "content-type": "application/json",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const context = { params: Promise.resolve({ userId: "other", runId: "id" }) };

  test("every admin API method rejects with the same JSON errors", async (t) => {
    t.mock.method(console, "error", () => {});
    for (const [method, handler] of [
      ["GET", settings.GET],
      ["PATCH", settings.PATCH],
      ["POST", users.POST],
      ["POST", startJobs.POST],
      ["GET", jobs.GET],
      ["POST", jobs.POST],
      ["DELETE", jobs.DELETE],
    ]) {
      for (const [currentSession, fail, status, message] of [
        [null, false, 401, "Authentication required."],
        [{ user: { role: "standard" } }, false, 403, "Admin access required."],
        [null, true, 503, "Authentication is temporarily unavailable."],
      ]) {
        session = currentSession;
        sessionError = fail;
        const response = await handler(request(method), context);
        assert.equal(response.status, status);
        assert.deepEqual(await response.json(), { error: message });
        assert.equal(response.headers.get("cache-control"), "no-store");
      }
    }
    sessionError = false;
  });

  test("authorized settings and user actions retain their session", async () => {
    session = { user: { id: "admin-id", role: "admin" } };
    const settingsResponse = await settings.GET(request("GET"), context);
    assert.deepEqual(await settingsResponse.json(), { amounts: [100] });
    const patchResponse = await settings.PATCH(
      request("PATCH", { amounts: [200] }),
      context,
    );
    assert.equal(patchResponse.status, 200);
    assert.deepEqual(savedSettings, {
      settings: { amounts: [200] },
      userId: "admin-id",
    });
    const selfResponse = await users.POST(
      request("POST", { action: "role", role: "subscribed" }),
      { params: Promise.resolve({ userId: "admin-id" }) },
    );
    assert.equal(selfResponse.status, 400);
    assert.equal(roleUpdate, undefined);
    const userResponse = await users.POST(
      request("POST", { action: "role", role: "subscribed" }),
      context,
    );
    assert.equal(userResponse.status, 200);
    assert.deepEqual(roleUpdate.body, { userId: "other", role: "subscribed" });
    if (previousUrl === undefined) delete process.env.BETTER_AUTH_URL;
    else process.env.BETTER_AUTH_URL = previousUrl;
  });
}
