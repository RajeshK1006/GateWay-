import { expect, type Page } from "@playwright/test";

export type RuntimeMonitor = {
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

/**
 * Strict browser runtime monitor shared by Playwright specs that assert
 * console errors, uncaught page errors, failed network requests and
 * unexpected HTTP 4xx/5xx responses.
 */
export function createMonitor(page: Page): RuntimeMonitor {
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

export async function expectNoPageOverflow(page: Page): Promise<void> {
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
