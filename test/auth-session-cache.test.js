import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { register } from "node:module";
import { fileURLToPath } from "node:url";

if (process.env.AUTH_SESSION_SERVER_TEST !== "1") {
  test("server session is shared within a render, but not across requests", () => {
    execFileSync(
      process.execPath,
      [
        "--conditions=react-server",
        "--experimental-test-module-mocks",
        fileURLToPath(import.meta.url),
      ],
      {
        env: { ...process.env, AUTH_SESSION_SERVER_TEST: "1" },
        stdio: "pipe",
      },
    );
  });
} else {
  test("server session is shared within a render, but not across requests", async () => {
    let calls = 0;
    let role = "admin";
    let accountQuery;
    register(
      `data:text/javascript,${encodeURIComponent(`
        export function resolve(specifier, context, nextResolve) {
          if (specifier === "next/headers" || specifier === "next/navigation") {
            specifier += ".js";
          }
          return nextResolve(specifier, context);
        }
      `)}`,
      import.meta.url,
    );
    mock.module("next/headers.js", {
      namedExports: { headers: async () => new Headers() },
    });
    mock.module("next/navigation.js", {
      namedExports: {
        redirect: (url) => {
          throw new Error(`redirect:${url}`);
        },
      },
    });
    mock.module("../lib/auth.js", {
      namedExports: {
        getAuth: async () => ({
          $context: Promise.resolve({
            adapter: {
              findMany: async (query) => {
                accountQuery = query;
                return [{ providerId: "credential" }];
              },
            },
          }),
          api: {
            getSession: async () => {
              calls++;
              return role ? { user: { role } } : null;
            },
          },
        }),
      },
    });

    const React = await import("react");
    const { default: server } =
      await import("next/dist/compiled/react-server-dom-webpack/server.node.js");
    const {
      getUserSession,
      getUserAccountProviders,
      requireSignedInUser,
      requireAdminUser,
    } = await import("../lib/auth-session.js");
    const seenRoles = [];
    async function Shell() {
      seenRoles.push((await getUserSession()).user.role);
      return null;
    }
    async function Page() {
      seenRoles.push((await requireSignedInUser("/dashboard")).user.role);
      return null;
    }
    async function render() {
      const stream = server.renderToReadableStream(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(Shell),
          React.createElement(Page),
        ),
        {},
        {
          onError: (error) => {
            throw error;
          },
        },
      );
      await new Response(stream).text();
    }

    await render();
    assert.equal(calls, 1);
    assert.deepEqual(seenRoles, ["admin", "admin"]);

    role = "standard";
    await render();
    assert.equal(calls, 2);
    assert.deepEqual(seenRoles, ["admin", "admin", "standard", "standard"]);

    assert.deepEqual(await getUserAccountProviders("user-1"), [
      { providerId: "credential" },
    ]);
    assert.deepEqual(accountQuery, {
      model: "account",
      where: [{ field: "userId", value: "user-1" }],
      select: ["providerId"],
    });
    assert.equal(calls, 2);

    await assert.rejects(requireAdminUser(), /redirect:\/dashboard/);
    role = null;
    await assert.rejects(
      requireSignedInUser("/send?senderCountry=GB"),
      /redirect:\/sign-in\?callbackURL=%2Fsend%3FsenderCountry%3DGB/,
    );
  });
}
