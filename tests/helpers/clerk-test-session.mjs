/**
 * Shared authenticated Clerk session for Node integration tests that request
 * protected pages (`/logs`).
 *
 * Uses the Clerk Backend API to create one session for the E2E test user per
 * test run, then mints short-lived session tokens from that session and sends
 * them as `Authorization: Bearer <token>`. The app's real Clerk proxy and
 * server-side `auth()` verify the token; no auth bypass exists in app code.
 *
 * The session token is cached in memory and refreshed automatically before it
 * expires. Missing Clerk env vars or an unreachable/misconfigured Clerk
 * instance fail the suite with a clear error; there is no unauthenticated
 * fallback.
 */

import { createRequire } from "node:module";
import { after } from "node:test";

const require = createRequire(import.meta.url);
const { createClerkClient } = require("@clerk/nextjs/server");

// Development session tokens live for 60 seconds. Refresh with a safety margin
// so a token cannot expire while a request is in flight.
const TOKEN_REFRESH_MARGIN_MS = 10_000;

const REQUIRED_ENV_VARS = [
  "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY",
  "CLERK_SECRET_KEY",
  "E2E_CLERK_USER_USERNAME",
];

let sessionStatePromise = null;
let sessionState = null;

function assertClerkTestEnv() {
  const missing = REQUIRED_ENV_VARS.filter(
    (name) => !process.env[name]?.trim(),
  );

  if (missing.length > 0) {
    throw new Error(
      `Clerk test authentication requires ${missing.join(", ")} in .env.local (see .env.example). Refusing to run /logs tests without an authenticated session.`,
    );
  }
}

function errorMessage(error) {
  if (error instanceof Error && error.message) {
    return error.message;
  }

  return String(error);
}

async function findTestUser(client, identifier) {
  const queries = identifier.includes("@")
    ? [
        { emailAddress: [identifier], limit: 1 },
        { username: [identifier], limit: 1 },
      ]
    : [{ username: [identifier], limit: 1 }];

  for (const query of queries) {
    const result = await client.users.getUserList(query);
    if (result.data.length > 0) {
      return result.data[0];
    }
  }

  return null;
}

function decodeTokenExpiryMs(jwt) {
  const payloadPart = jwt.split(".")[1];

  if (!payloadPart) {
    return 0;
  }

  const payload = JSON.parse(
    Buffer.from(payloadPart, "base64url").toString("utf8"),
  );

  return typeof payload.exp === "number" ? payload.exp * 1000 : 0;
}

async function initializeSession() {
  assertClerkTestEnv();

  const secretKey = process.env.CLERK_SECRET_KEY.trim();
  const identifier = process.env.E2E_CLERK_USER_USERNAME.trim();
  const client = createClerkClient({ secretKey });

  let user;
  try {
    user = await findTestUser(client, identifier);
  } catch (error) {
    throw new Error(
      `Unable to look up the Clerk E2E test user (check Clerk availability and E2E_CLERK_USER_USERNAME). ${errorMessage(error)}`,
    );
  }

  if (!user) {
    throw new Error(
      "No Clerk user matches E2E_CLERK_USER_USERNAME. Create/verify the E2E test user in the Clerk development instance before running /logs tests.",
    );
  }

  let session;
  try {
    session = await client.sessions.createSession({ userId: user.id });
  } catch (error) {
    throw new Error(
      `Unable to create a Clerk test session (check Clerk availability and credentials). ${errorMessage(error)}`,
    );
  }

  const primaryEmail =
    user.emailAddresses?.find(
      (address) => address.id === user.primaryEmailAddressId,
    )?.emailAddress ??
    user.emailAddresses?.[0]?.emailAddress ??
    null;

  return {
    client,
    sessionId: session.id,
    userId: user.id,
    email: primaryEmail,
    token: null,
    tokenExpiresAt: 0,
  };
}

/**
 * Returns the Clerk E2E test user's id and primary email for assertions that
 * compare provisioned `users` rows with Clerk's server-side record.
 */
export async function getClerkTestUser() {
  const state = await getSessionState();

  return { id: state.userId, email: state.email };
}

async function getSessionState() {
  if (!sessionStatePromise) {
    sessionStatePromise = initializeSession().then((state) => {
      sessionState = state;
      return state;
    });
  }

  return sessionStatePromise;
}

async function getUsableToken(state) {
  if (
    state.token &&
    state.tokenExpiresAt - Date.now() > TOKEN_REFRESH_MARGIN_MS
  ) {
    return state.token;
  }

  try {
    const { jwt } = await state.client.sessions.getToken(state.sessionId);
    const expiresAt = decodeTokenExpiryMs(jwt);

    if (!expiresAt) {
      throw new Error("Clerk returned a session token without an expiry.");
    }

    state.token = jwt;
    state.tokenExpiresAt = expiresAt;
    return jwt;
  } catch (error) {
    throw new Error(
      `Unable to refresh the Clerk test session token (check Clerk availability). ${errorMessage(error)}`,
    );
  }
}

/**
 * Returns the Authorization header for the shared test session, creating the
 * session on first use and refreshing its token when it is close to expiring.
 */
export async function getClerkTestAuthHeaders() {
  const state = await getSessionState();
  const token = await getUsableToken(state);

  return { authorization: `Bearer ${token}` };
}

after(async () => {
  const state = sessionState;

  if (!state) {
    return;
  }

  try {
    await state.client.sessions.revokeSession(state.sessionId);
  } catch {
    // Best-effort cleanup; test results have already been determined.
  }
});
