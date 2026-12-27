/**
 * Shared gateway test key fixture.
 *
 * Creates exactly one `test_s9_` user, org, team and API key per test run
 * through the app's existing data-layer functions. The full key is held only
 * in memory and sent by gateway suites via `authHeaders()`. On file completion
 * the key is revoked and all test rows are deleted in FK order.
 */

import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  projectRoot,
  runId,
  sql,
} from "./test-logs-helpers.mjs";

const TEST_PREFIX = "test_s9_";

registerHooks({
  resolve(specifier, context, nextResolve) {
    let candidate = null;

    if (specifier.startsWith("@/")) {
      candidate = path.join(projectRoot, "src", specifier.slice(2));
    } else if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith("file:")
    ) {
      const parentPath = fileURLToPath(context.parentURL);
      if (parentPath.startsWith(path.join(projectRoot, "src"))) {
        candidate = path.resolve(path.dirname(parentPath), specifier);
      }
    }

    if (candidate) {
      const options = [
        candidate,
        `${candidate}.ts`,
        path.join(candidate, "index.ts"),
      ];
      for (const option of options) {
        if (existsSync(option) && !option.endsWith(path.sep)) {
          const resolved = option.endsWith(".ts") ? option : `${option}.ts`;
          if (existsSync(resolved)) {
            return {
              url: pathToFileURL(resolved).href,
              shortCircuit: true,
            };
          }
        }
      }
    }

    return nextResolve(specifier, context);
  },
});

const { describeDbError } = await import("../../src/lib/db/errors.ts");
const { getOrCreateUser } = await import("../../src/lib/db/users.ts");
const { getOrCreateOwnedOrg } = await import("../../src/lib/db/orgs.ts");
const { createTeam } = await import("../../src/lib/db/teams.ts");
const { createApiKey, revokeApiKey } = await import(
  "../../src/lib/db/api-keys.ts"
);

async function createGatewayTestKey() {
  const clerkUserId = `${TEST_PREFIX}${runId}`;

  try {
    const user = await getOrCreateUser(clerkUserId, async () => ({
      email: `${clerkUserId}@example.test`,
      name: clerkUserId,
    }));
    const owned = await getOrCreateOwnedOrg(user);
    const team = await createTeam(owned.orgId, user.id, {
      name: `${TEST_PREFIX}team_${runId}`,
      monthlyBudgetInr: "5000.00",
    });
    const created = await createApiKey(owned.orgId, user.id, {
      teamId: team.id,
      name: `${TEST_PREFIX}key_${runId}`,
    });

    return {
      userId: user.id,
      orgId: owned.orgId,
      teamId: team.id,
      keyId: created.apiKey.id,
      key: created.key,
    };
  } catch (error) {
    throw new Error(
      `Gateway test key setup failed (${describeDbError(error)}). ` +
        "Ensure DATABASE_URL in .env.local points to the DEV database.",
    );
  }
}

const fixture = await createGatewayTestKey();

async function cleanupGatewayTestData() {
  await revokeApiKey(fixture.orgId, fixture.userId, fixture.keyId);
  // Delete all keys for this run's test org first (including sibling keys
  // created by tests), then memberships, teams, org and user in FK order.
  await sql.query("delete from public.api_keys where org_id = $1", [
    fixture.orgId,
  ]);
  await sql.query(
    "delete from public.memberships where org_id = $1 or user_id = $2",
    [fixture.orgId, fixture.userId],
  );
  await sql.query("delete from public.teams where org_id = $1", [
    fixture.orgId,
  ]);
  await sql.query("delete from public.orgs where id = $1", [fixture.orgId]);
  await sql.query("delete from public.users where id = $1", [fixture.userId]);
}

after(async () => {
  await cleanupGatewayTestData();
});

export function authHeaders() {
  return { authorization: `Bearer ${fixture.key}` };
}

export function getGatewayTestContext() {
  return {
    userId: fixture.userId,
    orgId: fixture.orgId,
    teamId: fixture.teamId,
    keyId: fixture.keyId,
  };
}

export function getGatewayTestOwnership() {
  return {
    orgId: fixture.orgId,
    teamId: fixture.teamId,
    keyId: fixture.keyId,
  };
}
