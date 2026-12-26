import {
  test as base,
  expect,
  type Page,
} from "@playwright/test";

type AllowedHttpRule = {
  path: string | RegExp;
  status?: number;
  method?: string;
};

type RuntimeMonitor = {
  /** Allow an expected HTTP 4xx/5xx response (for example the intentional 404). */
  allowHttp: (rule: AllowedHttpRule) => void;
  /** Allow an expected console error caused by an intentional response. */
  allowConsole: (pattern: RegExp) => void;
};

function pathName(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

/**
 * Extends every test with browser runtime monitoring:
 * - console errors
 * - uncaught page errors
 * - genuine failed network requests
 * - unexpected HTTP 4xx/5xx responses
 *
 * Intentionally aborted requests (normal navigations) and browser-shutdown
 * errors are ignored. Tests explicitly allow expected responses such as the
 * branded 404 route.
 */
const test = base.extend<{ monitor: RuntimeMonitor }>({
  monitor: async ({ page }, provide) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const failedRequests: string[] = [];
    const unexpectedHttp: string[] = [];
    const allowedHttp: AllowedHttpRule[] = [];
    const allowedConsole: RegExp[] = [];

    const isAllowedHttp = (
      status: number,
      method: string,
      url: string,
    ): boolean => {
      const path = pathName(url);

      return allowedHttp.some((rule) => {
        const pathMatches =
          typeof rule.path === "string"
            ? rule.path === path
            : rule.path.test(path);

        return (
          pathMatches &&
          (rule.status === undefined || rule.status === status) &&
          (rule.method === undefined || rule.method === method)
        );
      });
    };

    page.on("console", (message) => {
      if (message.type() !== "error") {
        return;
      }

      if (allowedConsole.some((pattern) => pattern.test(message.text()))) {
        return;
      }

      const location = message.location();
      consoleErrors.push(
        `${message.text()}${location.url ? ` (${location.url})` : ""}`,
      );
    });

    page.on("pageerror", (error) => {
      pageErrors.push(error.stack ?? `${error.name}: ${error.message}`);
    });

    page.on("requestfailed", (request) => {
      const failure = request.failure()?.errorText ?? "unknown failure";

      // Normal navigations abort in-flight requests. Browser shutdown can also
      // surface as an abort; neither is an application failure.
      if (
        page.isClosed() ||
        /ERR_ABORTED|NS_BINDING_ABORTED|Target closed|Browser has been closed/i.test(
          failure,
        )
      ) {
        return;
      }

      failedRequests.push(
        `${request.method()} ${request.url()} — ${failure}`,
      );
    });

    page.on("response", (response) => {
      const status = response.status();

      if (status < 400) {
        return;
      }

      const request = response.request();

      if (isAllowedHttp(status, request.method(), response.url())) {
        return;
      }

      unexpectedHttp.push(
        `${status} ${request.method()} ${response.url()}`,
      );
    });

    await provide({
      allowHttp: (rule) => allowedHttp.push(rule),
      allowConsole: (pattern) => allowedConsole.push(pattern),
    });

    expect(consoleErrors, "browser console errors").toEqual([]);
    expect(pageErrors, "uncaught page errors").toEqual([]);
    expect(failedRequests, "failed network requests").toEqual([]);
    expect(unexpectedHttp, "unexpected HTTP 4xx/5xx responses").toEqual([]);
  },
});

async function expectNoPageOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );

  expect(overflow, "page-level horizontal overflow in pixels").toBeLessThanOrEqual(
    1,
  );
}

test("home page renders and primary navigation works", async ({ page }) => {
  await page.goto("/");

  await expect(page).toHaveTitle("LLM Gateway");
  await expect(
    page.getByRole("heading", { level: 1, name: "LLM Gateway" }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Overview", exact: true }))
    .toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("link", { name: "View request logs" }))
    .toBeVisible();

  await page.getByRole("link", { name: "Request logs", exact: true }).click();

  await expect(page).toHaveURL(/\/logs$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Request logs" }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Request logs", exact: true }))
    .toHaveAttribute("aria-current", "page");

  const logsRegion = page.getByRole("region", { name: "Request logs table" });
  const hasTable = (await logsRegion.count()) > 0;
  if (hasTable) {
    await expect(
      logsRegion.getByRole("columnheader", { name: "Cost" }),
    ).toBeVisible();
    await expect(
      logsRegion.getByRole("columnheader", { name: "Team" }),
    ).toBeVisible();
    await expect(
      logsRegion.locator("thead tr").getByRole("columnheader"),
    ).toHaveCount(8);

    const headerTexts = await logsRegion
      .locator("thead tr th")
      .allTextContents();
    const costColumnIndex = headerTexts.findIndex(
      (text) => text.trim() === "Cost",
    );
    expect(costColumnIndex).toBeGreaterThanOrEqual(0);
    const costCells = logsRegion.locator(
      `tbody tr td:nth-child(${costColumnIndex + 1})`,
    );
    if ((await costCells.count()) > 0) {
      await expect(costCells.first()).toHaveText(
        /^(—|₹0\.00|₹\d+(?:\.\d{1,4})?)$/,
      );
      const style = await costCells
        .first()
        .evaluate((element) => ({
          textAlign: getComputedStyle(element).textAlign,
          fontVariantNumeric: getComputedStyle(element).fontVariantNumeric,
        }));
      expect(style.textAlign).toBe("right");
      expect(style.fontVariantNumeric).toContain("tabular-nums");
    }
  }

  await expectNoPageOverflow(page);
});

test("request logs filters can be applied and cleared", async ({ page }) => {
  await page.goto("/logs");

  await expect(page).toHaveTitle("Request logs | LLM Gateway");
  await expect(
    page.getByRole("heading", { level: 1, name: "Request logs" }),
  ).toBeVisible();
  await expect(
    page.getByRole("form", { name: "Filter request logs" }),
  ).toBeVisible();

  const search = page.getByRole("searchbox", { name: "Search" });
  await expect(search).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Apply filters" }),
  ).toBeVisible();

  // Wait for the streamed content to settle past the loading skeleton.
  await expect(
    page.getByRole("status", { name: "Loading request logs" }),
  ).toHaveCount(0);

  const noMatchTerm = `smoke-no-match-${Date.now()}`;
  await search.fill(noMatchTerm);
  await page.getByRole("button", { name: "Apply filters" }).click();

  await expect(page).toHaveURL(
    new RegExp(`/logs\\?q=${noMatchTerm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`),
  );
  await expect(page.getByText("No request logs match these filters"))
    .toBeVisible();

  await page.getByRole("link", { name: "Clear filters" }).click();

  await expect(page).toHaveURL(/\/logs$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Request logs" }),
  ).toBeVisible();

  await expectNoPageOverflow(page);
});

test("intentional 404 is verified by HTTP status and is not a network failure", async ({
  page,
  monitor,
}) => {
  monitor.allowHttp({ path: "/this-route-does-not-exist", status: 404 });
  monitor.allowConsole(/Failed to load resource.*404/i);

  const response = await page.goto("/this-route-does-not-exist");

  expect(response).not.toBeNull();
  expect(response?.status()).toBe(404);

  await expect(page).toHaveTitle("Page not found | LLM Gateway");
  await expect(
    page.getByRole("heading", { level: 1, name: "Page not found" }),
  ).toBeVisible();

  await page.getByRole("link", { name: "Back to home" }).click();

  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "LLM Gateway" }),
  ).toBeVisible();

  await expectNoPageOverflow(page);
});
