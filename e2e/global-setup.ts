import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { loadEnvFile } from "node:process";
import { clerk, clerkSetup } from "@clerk/testing/playwright";
import { chromium, type FullConfig } from "@playwright/test";
import { neon } from "@neondatabase/serverless";
import {
  cleanupDashboardFixtures,
  seedDashboardFixtures,
  TEST_S11_PREFIX,
  TEST_S12_PREFIX,
} from "../tests/helpers/dashboard-fixtures.mjs";
import {
  cleanupRequestLogFixtures,
  seedRequestLogFixtures,
  TEST_S10_PREFIX,
} from "../tests/helpers/request-log-fixtures.mjs";
import { E2E_AUTH_STATE_PATH } from "./auth-state";

const ENV_LOCAL_PATH = path.resolve(process.cwd(), ".env.local");

if (existsSync(ENV_LOCAL_PATH)) {
  loadEnvFile(ENV_LOCAL_PATH);
}

const REQUIRED_E2E_ENV = [
  "E2E_CLERK_USER_USERNAME",
  "E2E_CLERK_USER_PASSWORD",
];

const E2E_LOG_FIXTURE_PREFIX = `${TEST_S10_PREFIX}e2e_smoke`;
const E2E_DASHBOARD_FIXTURE_PREFIX = `${TEST_S11_PREFIX}e2e_dashboard`;
const E2E_S12_FIXTURE_PREFIX = `${TEST_S12_PREFIX}e2e_breakdowns`;
const E2E_S12_TEAM_NAME = `${TEST_S12_PREFIX}e2e_team`;

type SqlClient = {
  query: (
    query: string,
    params?: unknown[],
  ) => Promise<Array<Record<string, unknown>>>;
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function findOwnerOrgId(
  sql: SqlClient,
  clerkUserId: string,
): Promise<string | null> {
  const rows = await sql.query(
    `select m.org_id
       from public.users u
       join public.memberships m on m.user_id = u.id
      where u.clerk_user_id = $1 and m.role = 'owner'
      order by m.id
      limit 1`,
    [clerkUserId],
  );
  const orgId = rows[0]?.org_id;

  return typeof orgId === "string" ? orgId : null;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }

  return String(error);
}

/**
 * Creates one signed-in Playwright storage state for the E2E Clerk user.
 * Every Playwright project/context reuses it; signed-out auth tests explicitly
 * start with an empty storage state.
 */
export default async function globalSetup(
  config: FullConfig,
): Promise<() => Promise<void>> {
  try {
    await clerkSetup();
  } catch (error) {
    throw new Error(
      `Clerk Playwright setup failed. Check NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY, CLERK_SECRET_KEY and Clerk availability. ${errorMessage(error)}`,
    );
  }

  const identifier = process.env.E2E_CLERK_USER_USERNAME?.trim();
  const password = process.env.E2E_CLERK_USER_PASSWORD?.trim();
  const missing = REQUIRED_E2E_ENV.filter((name) => !process.env[name]?.trim());

  if (missing.length > 0 || !identifier || !password) {
    throw new Error(
      `Clerk Playwright sign-in requires ${missing.join(", ")} in .env.local (see .env.example).`,
    );
  }
  const baseURL =
    config.projects[0]?.use.baseURL ?? "http://localhost:3100";

  const browser = await chromium.launch();

  try {
    const context = await browser.newContext();

    try {
      const page = await context.newPage();
      await page.goto(baseURL);

      try {
        await clerk.signIn({
          page,
          signInParams: {
            strategy: "password",
            identifier,
            password,
          },
        });

        // A fresh Playwright context is an untrusted client, so the dev
        // instance may stop at `needs_client_trust` without creating a
        // session. For verified `+clerk_test` emails, complete sign-in with
        // Clerk's test email code through the same @clerk/testing helper.
        const signedInAfterPassword = await page
          .waitForFunction(() => window.Clerk?.user != null, undefined, {
            timeout: 5_000,
          })
          .then(() => true)
          .catch(() => false);

        if (!signedInAfterPassword) {
          if (!identifier.includes("+clerk_test")) {
            throw new Error(
              "Clerk password sign-in did not complete (client trust is required). Use a Clerk test email containing +clerk_test or configure client trust for the E2E user.",
            );
          }

          await clerk.signIn({
            page,
            signInParams: {
              strategy: "email_code",
              identifier,
            },
          });
        }
      } catch (error) {
        throw new Error(
          `Clerk Playwright sign-in failed for E2E_CLERK_USER_USERNAME. ${errorMessage(error)}`,
        );
      }

      await page.waitForFunction(() => window.Clerk?.user != null);

      if (page.url() !== baseURL && !page.url().startsWith(`${baseURL}/`)) {
        throw new Error(
          `Clerk Playwright sign-in ended on an unexpected origin: ${new URL(page.url()).origin}`,
        );
      }

      const clerkUserId = await page.evaluate(
        () =>
          (
            window as unknown as {
              Clerk?: { user?: { id?: string } };
            }
          ).Clerk?.user?.id ?? null,
      );

      if (!clerkUserId) {
        throw new Error("Clerk Playwright sign-in returned no user id.");
      }

      const databaseUrl = process.env.DATABASE_URL?.trim();

      if (!databaseUrl) {
        throw new Error(
          "DATABASE_URL is required for Playwright /logs fixtures. Set it in .env.local or the environment.",
        );
      }

      const sql = neon(databaseUrl) as unknown as SqlClient;

      // A signed-in `/logs` visit provisions the E2E user's row and owned org.
      await page.goto(`${baseURL}/logs`, { waitUntil: "domcontentloaded" });

      let orgId: string | null = null;
      const deadline = Date.now() + 20_000;

      while (!orgId && Date.now() < deadline) {
        orgId = await findOwnerOrgId(sql, clerkUserId);
        if (!orgId) {
          await sleep(250);
        }
      }

      if (!orgId) {
        throw new Error(
          "Unable to resolve the E2E user's owned org before seeding /logs fixtures.",
        );
      }

      // Clear stale rows from an interrupted run, then seed test_s10_ rows.
      await cleanupRequestLogFixtures(sql, E2E_LOG_FIXTURE_PREFIX);
      await seedRequestLogFixtures(sql, {
        orgId,
        fixtureRunId: "e2e",
        label: "smoke",
        count: 12,
      });

      // Dashboard fixtures: a row 12 days old makes 7d and 30d spends differ,
      // and a 45-day row keeps the 90d range distinct too.
      await cleanupDashboardFixtures(sql, E2E_DASHBOARD_FIXTURE_PREFIX);
      const dashboardBase = Date.now();
      await seedDashboardFixtures(sql, {
        orgId,
        fixtureRunId: "e2e",
        label: "dashboard",
        rows: [
          {
            createdAt: new Date(dashboardBase - 10 * 60 * 1000),
            costInr: "1000.000000",
            status: 200,
          },
          {
            createdAt: new Date(dashboardBase - 26 * 60 * 60 * 1000),
            costInr: "250.500000",
            status: 201,
          },
          {
            createdAt: new Date(dashboardBase - 3 * 24 * 60 * 60 * 1000),
            costInr: "0.000000",
            status: 500,
          },
          {
            createdAt: new Date(dashboardBase - 12 * 24 * 60 * 60 * 1000),
            costInr: "500.000000",
            status: 200,
          },
          {
            createdAt: new Date(dashboardBase - 45 * 24 * 60 * 60 * 1000),
            costInr: "50.000000",
            status: 200,
          },
        ],
      });

      // S12 breakdown fixtures: a current-MTD, over-budget team with a tagged
      // user and model row so the three dashboard breakdown sections have
      // deterministic fixture values on desktop and mobile.
      await cleanupDashboardFixtures(sql, E2E_S12_FIXTURE_PREFIX);
      await sql.query(
        `delete from public.teams
          where org_id = $1 and name = $2`,
        [orgId, E2E_S12_TEAM_NAME],
      );
      const ownerUserRows = await sql.query(
        `select id
           from public.users
          where clerk_user_id = $1`,
        [clerkUserId],
      );
      const ownerUserId = ownerUserRows[0]?.id ?? null;
      const s12TeamRows = await sql.query(
        `insert into public.teams
           (org_id, name, monthly_budget_inr, created_by, updated_by)
         values ($1, $2, '100.00', $3, $3)
         returning id`,
        [orgId, E2E_S12_TEAM_NAME, ownerUserId],
      );
      const s12TeamId = s12TeamRows[0]?.id;
      if (typeof s12TeamId !== "string") {
        throw new Error("Unable to create the S12 Playwright fixture team.");
      }

      await seedDashboardFixtures(sql, {
        orgId,
        fixtureRunId: "e2e",
        label: "breakdowns",
        featureTagPrefix: TEST_S12_PREFIX,
        rows: [
          {
            teamId: s12TeamId,
            createdAt: new Date(),
            costInr: "150.000000",
            status: 200,
            userTag: `${TEST_S12_PREFIX}e2e_user`,
            model: "e2e-model",
            provider: "groq",
          },
        ],
      });

      await mkdir(path.dirname(E2E_AUTH_STATE_PATH), { recursive: true });
      await context.storageState({ path: E2E_AUTH_STATE_PATH });

      return async () => {
        await cleanupRequestLogFixtures(sql, E2E_LOG_FIXTURE_PREFIX);
        await cleanupDashboardFixtures(sql, E2E_DASHBOARD_FIXTURE_PREFIX);
        await cleanupDashboardFixtures(sql, E2E_S12_FIXTURE_PREFIX);
        await sql.query("delete from public.teams where id = $1", [s12TeamId]);
      };
    } finally {
      await context.close();
    }
  } finally {
    await browser.close();
  }
}
