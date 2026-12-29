import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import {
  isProtectedRoute,
  isPublicRoute,
} from "../../src/lib/auth/routes.ts";
import { authHeaders } from "../helpers/gateway-test-key.mjs";
import {
  postJson,
  runId,
  startNextServer,
} from "../helpers/test-logs-helpers.mjs";

describe("auth route rules (pure)", () => {
  it("protects dashboard routes and their subpaths", () => {
    for (const pathname of [
      "/dashboard",
      "/dashboard/",
      "/dashboard/team",
      "/logs",
      "/logs/",
      "/logs/123",
      "/teams",
      "/teams/new",
      "/keys",
      "/keys/abc",
    ]) {
      assert.equal(isProtectedRoute(pathname), true, `${pathname} protected`);
      assert.equal(isPublicRoute(pathname), false, `${pathname} not public`);
    }
  });

  it("keeps the home page, auth pages and API v1 public", () => {
    for (const pathname of [
      "/",
      "/sign-in",
      "/sign-in/factor-one",
      "/sign-up",
      "/sign-up/verify",
      "/api/v1",
      "/api/v1/chat/completions",
      "/api/v1/models",
    ]) {
      assert.equal(isPublicRoute(pathname), true, `${pathname} public`);
      assert.equal(isProtectedRoute(pathname), false, `${pathname} not protected`);
    }
  });

  it("matches route prefixes only on path segment boundaries", () => {
    for (const pathname of [
      "/logs-old",
      "/teamship",
      "/keysmith",
      "/api/v10",
      "/sign-in-help",
      "/sign-up-extra",
    ]) {
      assert.equal(isProtectedRoute(pathname), false, `${pathname} not protected`);
      assert.equal(isPublicRoute(pathname), false, `${pathname} not public`);
    }
  });
});

describe(
  "Clerk route protection (signed out, DEV instance)",
  { concurrency: false },
  () => {
    let server;

    before(async () => {
      server = await startNextServer();
    });

    after(async () => {
      await server?.stop();
    });

    async function fetchNoRedirect(pathname, init = {}) {
      return fetch(`${server.baseUrl}${pathname}`, {
        ...init,
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(30000),
      });
    }

    // Clerk development instances hand document requests without their dev
    // browser cookie to Clerk's Frontend API handshake first. Node's fetch has
    // no cookie jar, so send the cookie a browser would already hold after
    // that one-time handshake. There is no session cookie, so the request is
    // evaluated as signed out.
    const signedOutDocumentHeaders = {
      accept: "text/html",
      cookie: "__clerk_db_jwt=test-signed-out-dev-browser",
    };

    it("signed-out GET /logs redirects to /sign-in", async () => {
      const response = await fetchNoRedirect("/logs", {
        headers: signedOutDocumentHeaders,
      });

      assert.ok(
        [302, 303, 307, 308].includes(response.status),
        `expected redirect, got ${response.status}`,
      );

      const location = response.headers.get("location");
      assert.ok(location, "expected a Location header");

      const target = new URL(location, server.baseUrl);
      assert.equal(target.pathname, "/sign-in");
      assert.equal(
        target.searchParams.get("redirect_url"),
        `${server.baseUrl}/logs`,
      );
    });

    it("signed-out /, /sign-in and /sign-up render with HTTP 200", async () => {
      const expectations = [
        ["/", "LLM Gateway"],
        ["/sign-in", "Sign in"],
        ["/sign-up", "Sign up"],
      ];

      for (const [pathname, title] of expectations) {
        const response = await fetchNoRedirect(pathname, {
          headers: signedOutDocumentHeaders,
        });
        const html = await response.text();

        assert.equal(response.status, 200, `${pathname} status`);
        assert.equal(
          response.headers.get("location"),
          null,
          `${pathname} must not redirect`,
        );
        assert.ok(
          response.headers.get("content-type")?.includes("text/html"),
          `${pathname} content type`,
        );
        assert.ok(
          html.includes(`<title>${title}`),
          `${pathname} should include its title, got: ${html.slice(0, 300)}`,
        );
      }
    });

    it("signed-out POST /api/v1/chat/completions is not redirected and returns the gateway error", async () => {
      const tag = `gw-test-auth-public-${runId}`;
      const response = await fetchNoRedirect("/api/v1/chat/completions", {
        method: "POST",
        headers: {
          ...authHeaders(),
          "content-type": "application/json",
          "x-gw-user": tag,
        },
        body: JSON.stringify({ messages: [] }),
      });

      assert.equal(response.status, 400);
      assert.equal(response.headers.get("location"), null);
      assert.ok(
        response.headers.get("content-type")?.includes("application/json"),
        "gateway error should be JSON",
      );

      const result = await postJson(
        server.baseUrl,
        { messages: [] },
        { ...authHeaders(), "x-gw-user": `${tag}-post` },
      );

      assert.equal(result.status, 400);
      assert.equal(result.json?.error?.code, "invalid_request");
      assert.equal(result.json?.error?.type, "invalid_request_error");
    });
  },
);
