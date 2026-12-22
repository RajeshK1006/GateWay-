import { expect, test, type Page } from "@playwright/test";

type RuntimeMonitor = {
  allowHttp: (rule: {
    path: string | RegExp;
    status?: number;
    method?: string;
  }) => void;
  assertClean: () => void;
};

function pathName(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

function createMonitor(page: Page): RuntimeMonitor {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const failedRequests: string[] = [];
  const unexpectedHttp: string[] = [];
  const allowedHttp: Array<{
    path: string | RegExp;
    status?: number;
    method?: string;
  }> = [];

  page.on("console", (message) => {
    if (message.type() === "error") {
      const location = message.location();
      consoleErrors.push(
        `${message.text()}${location.url ? ` (${location.url})` : ""}`,
      );
    }
  });

  page.on("pageerror", (error) => {
    pageErrors.push(error.stack ?? `${error.name}: ${error.message}`);
  });

  page.on("requestfailed", (request) => {
    const failure = request.failure()?.errorText ?? "unknown failure";

    if (
      page.isClosed() ||
      /ERR_ABORTED|NS_BINDING_ABORTED|Target closed|Browser has been closed/i.test(
        failure,
      )
    ) {
      return;
    }

    failedRequests.push(`${request.method()} ${request.url()} - ${failure}`);
  });

  page.on("response", (response) => {
    const status = response.status();

    if (status < 400) {
      return;
    }

    const request = response.request();
    const path = pathName(response.url());
    const allowed = allowedHttp.some((rule) => {
      const pathMatches =
        typeof rule.path === "string"
          ? rule.path === path
          : rule.path.test(path);

      return (
        pathMatches &&
        (rule.status === undefined || rule.status === status) &&
        (rule.method === undefined || rule.method === request.method())
      );
    });

    if (!allowed) {
      unexpectedHttp.push(`${status} ${request.method()} ${response.url()}`);
    }
  });

  return {
    allowHttp: (rule) => allowedHttp.push(rule),
    assertClean: () => {
      expect(consoleErrors, "browser console errors").toEqual([]);
      expect(pageErrors, "uncaught page errors").toEqual([]);
      expect(failedRequests, "failed network requests").toEqual([]);
      expect(unexpectedHttp, "unexpected HTTP 4xx/5xx responses").toEqual([]);
    },
  };
}

async function expectNoPageOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );

  expect(
    overflow,
    "page-level horizontal overflow in pixels",
  ).toBeLessThanOrEqual(1);
}

test.describe("signed-out auth journeys", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("signed-out /logs redirects to /sign-in", async ({ page }) => {
    const monitor = createMonitor(page);

    await page.goto("/logs");

    await expect(page).toHaveURL(/\/sign-in\?redirect_url=/);
    await expect(page).toHaveTitle("Sign in | LLM Gateway");
    await expect(
      page.getByRole("heading", { name: /sign in/i }).first(),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Sign in", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Request logs", exact: true }),
    ).toHaveCount(0);
    await expectNoPageOverflow(page);
    monitor.assertClean();
  });

  test("sign-in page renders cleanly", async ({ page }) => {
    const monitor = createMonitor(page);

    const response = await page.goto("/sign-in");

    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle("Sign in | LLM Gateway");
    await expect(
      page.getByRole("heading", { name: /sign in/i }).first(),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Sign in", exact: true }),
    ).toBeVisible();
    await expectNoPageOverflow(page);
    monitor.assertClean();
  });
});

test.describe("signed-in header", () => {
  test("shows the request logs link and Clerk user menu", async ({ page }) => {
    const monitor = createMonitor(page);

    await page.goto("/");

    await expect(
      page.getByRole("link", { name: "Request logs", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Sign in", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /open user menu/i }),
    ).toBeVisible();
    await expectNoPageOverflow(page);
    monitor.assertClean();
  });
});
