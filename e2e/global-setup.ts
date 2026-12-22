import { mkdir } from "node:fs/promises";
import path from "node:path";
import { clerk, clerkSetup } from "@clerk/testing/playwright";
import { chromium, type FullConfig } from "@playwright/test";
import { E2E_AUTH_STATE_PATH } from "./auth-state";

const REQUIRED_E2E_ENV = [
  "E2E_CLERK_USER_USERNAME",
  "E2E_CLERK_USER_PASSWORD",
];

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
export default async function globalSetup(config: FullConfig): Promise<void> {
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

      await mkdir(path.dirname(E2E_AUTH_STATE_PATH), { recursive: true });
      await context.storageState({ path: E2E_AUTH_STATE_PATH });
    } finally {
      await context.close();
    }
  } finally {
    await browser.close();
  }
}
