// End-to-end checks for the UI Slice 2 error experience.
//
// Run with:
//   npm run test:errors
//
// What this does:
//   1. Copies the app into temporary in-repo directories and junctions
//      node_modules, because a running `next dev` holds the project dev lock.
//   2. Builds two throwaway copies with temporary crash routes/components,
//      starts `next start`, and drives headless Chrome over the DevTools
//      Protocol using only Node built-ins (no new dependency).
//   3. Deletes every temporary copy, including the crash routes.
//
// Requirements:
//   - Node.js 22+ (global WebSocket/fetch). This repo currently runs Node 26.
//   - Google Chrome, Chromium or Edge. Override discovery with CHROME_PATH.
//
// The test never triggers a crash in the real source tree, never commits a
// fake crash route, and does not need the database or Groq credentials. It
// loads .env.local because the app's root layout uses Clerk and the temporary
// production server needs Clerk keys to render.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer as createNetServer } from "node:net";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const nextBin = path.join(
  projectRoot,
  "node_modules",
  "next",
  "dist",
  "bin",
  "next",
);

const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const chromePath = findChrome();
const chromeSkip = chromePath
  ? false
  : "Chrome/Chromium/Edge not found. Set CHROME_PATH to run the error-boundary tests.";

const copyItems = [
  "src",
  "public",
  "package.json",
  "package-lock.json",
  "next.config.ts",
  "tsconfig.json",
  "components.json",
  "eslint.config.mjs",
  "postcss.config.mjs",
  "next-env.d.ts",
  "AGENTS.md",
];

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    process.env.LOCALAPPDATA
      ? path.join(
          process.env.LOCALAPPDATA,
          "Google",
          "Chrome",
          "Application",
          "chrome.exe",
        )
      : undefined,
    "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].filter(Boolean);

  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = createNetServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function stopProcess(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) {
        return;
      }
      settled = true;
      resolve();
    };

    child.once("exit", finish);

    if (process.platform === "win32") {
      spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
      });
    } else {
      child.kill("SIGTERM");
    }

    setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // Already exited.
      }
      finish();
    }, 10000).unref();
  });
}

async function waitForHttp(url, child, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (child && (child.exitCode !== null || child.signalCode !== null)) {
      throw new Error("Process exited before becoming ready.");
    }

    try {
      const response = await fetch(url, {
        cache: "no-store",
        signal: AbortSignal.timeout(2000),
      });
      if (response.status < 500) {
        return response;
      }
    } catch {
      // Keep waiting.
    }

    await sleep(250);
  }

  throw new Error(`Timed out waiting for ${url}`);
}

function removeCopySafely(copyRoot) {
  const nodeModules = path.join(copyRoot, "node_modules");

  if (existsSync(nodeModules)) {
    if (process.platform === "win32") {
      // Remove the junction itself, never the real node_modules it points to.
      spawnSync("cmd", ["/c", "rmdir", nodeModules], { stdio: "ignore" });
    } else {
      rmSync(nodeModules, { force: true });
    }
  }

  rmSync(copyRoot, { recursive: true, force: true });
}

function createCopy(label, mutate) {
  const copyRoot = path.join(projectRoot, `.test-errors-${label}-${runId}`);
  removeCopySafely(copyRoot);
  mkdirSync(copyRoot, { recursive: true });

  for (const item of copyItems) {
    const source = path.join(projectRoot, item);
    if (!existsSync(source)) {
      continue;
    }
    cpSync(source, path.join(copyRoot, item), { recursive: true });
  }

  symlinkSync(
    path.join(projectRoot, "node_modules"),
    path.join(copyRoot, "node_modules"),
    process.platform === "win32" ? "junction" : "dir",
  );

  mutate?.(copyRoot);
  return copyRoot;
}

function buildCopy(copyRoot, label) {
  const result = spawnSync(process.execPath, [nextBin, "build"], {
    cwd: copyRoot,
    env: process.env,
    encoding: "utf8",
    timeout: 10 * 60 * 1000,
    maxBuffer: 20 * 1024 * 1024,
    windowsHide: true,
  });

  assert.equal(
    result.status,
    0,
    `${label}: next build failed\n${result.stdout ?? ""}\n${result.stderr ?? ""}`,
  );
}

async function startServer(copyRoot) {
  const port = await getFreePort();
  const child = spawn(
    process.execPath,
    [nextBin, "start", "-p", String(port)],
    {
      cwd: copyRoot,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    },
  );

  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk;
  });
  child.stderr.on("data", (chunk) => {
    output += chunk;
  });

  try {
    await waitForHttp(`http://127.0.0.1:${port}/`, child, 80000);
  } catch (error) {
    await stopProcess(child);
    throw new Error(`${error.message}\nNext.js output:\n${output}`);
  }

  return { child, port };
}

async function connectCdp(copyRoot) {
  assert.ok(chromePath, "Chrome is required to connect to CDP");

  const debugPort = await getFreePort();
  const profileDir = path.join(copyRoot, ".chrome-profile");
  const chrome = spawn(
    chromePath,
    [
      "--headless=new",
      "--disable-gpu",
      "--disable-extensions",
      "--hide-scrollbars",
      "--mute-audio",
      "--no-first-run",
      "--remote-allow-origins=*",
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${profileDir}`,
      "about:blank",
    ],
    { stdio: "ignore", windowsHide: true },
  );

  try {
    await waitForHttp(`http://127.0.0.1:${debugPort}/json/version`, null, 30000);

    const targets = await (
      await fetch(`http://127.0.0.1:${debugPort}/json/list`)
    ).json();
    const pageTarget = targets.find((target) => target.type === "page");
    assert.ok(pageTarget, "Chrome page target not found");

    const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener("open", resolve, { once: true });
      ws.addEventListener("error", reject, { once: true });
    });

    let nextId = 1;
    const pending = new Map();
    let consoleMessages = [];

    ws.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);

      if (message.method === "Runtime.consoleAPICalled") {
        const text = (message.params.args ?? [])
          .map((arg) => arg.value ?? arg.description ?? "")
          .join(" ");
        consoleMessages.push({ type: message.params.type, text });
      }

      if (message.id && pending.has(message.id)) {
        const { resolve, reject } = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) {
          reject(new Error(JSON.stringify(message.error)));
        } else {
          resolve(message.result);
        }
      }
    });

    function send(method, params = {}) {
      const id = nextId++;
      const promise = new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
      });
      ws.send(JSON.stringify({ id, method, params }));
      return promise;
    }

    await send("Page.enable");
    await send("Runtime.enable");

    return {
      send,
      resetConsole() {
        consoleMessages = [];
      },
      getConsole() {
        return consoleMessages;
      },
      async evaluate(expression) {
        const result = await send("Runtime.evaluate", {
          expression,
          returnByValue: true,
          awaitPromise: true,
        });
        if (result.exceptionDetails) {
          throw new Error(
            result.exceptionDetails.text ?? "Runtime.evaluate failed",
          );
        }
        return result.result.value;
      },
      async close() {
        try {
          ws.close();
        } catch {
          // Already closed.
        }
        await stopProcess(chrome);
      },
    };
  } catch (error) {
    await stopProcess(chrome);
    throw error;
  }
}

async function waitForCondition(cdp, expression, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    try {
      if (await cdp.evaluate(expression)) {
        return true;
      }
    } catch {
      // Navigation is still in progress.
    }
    await sleep(250);
  }

  return false;
}

async function navigate(
  cdp,
  url,
  { width = 1440, height = 1000, mobile = false, expectedH1 } = {},
) {
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 1,
    mobile,
  });
  cdp.resetConsole();
  await cdp.send("Page.navigate", { url });

  const condition = expectedH1
    ? `document.readyState === "complete" && document.querySelector("h1")?.textContent.trim() === ${JSON.stringify(
        expectedH1,
      )}`
    : 'document.readyState === "complete"';

  const ready = await waitForCondition(cdp, condition, 15000);
  assert.ok(
    ready,
    `Timed out waiting for ${url}${
      expectedH1 ? ` to show h1 "${expectedH1}"` : ""
    }`,
  );
}

async function click(cdp, selector) {
  const clicked = await cdp.evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element) return false;
    element.click();
    return true;
  })()`);
  assert.equal(clicked, true, `Expected ${selector} to exist and be clickable`);
}

const probePage = (secret) => String.raw`(() => {
  const h1 = document.querySelector("h1");
  const body = document.body;
  const bodyStyle = getComputedStyle(body);
  const h1Style = h1 ? getComputedStyle(h1) : null;
  const links = [...document.querySelectorAll("main a")].map((a) => ({
    text: a.textContent.trim(),
    href: a.getAttribute("href"),
    tag: a.tagName,
  }));

  return {
    pathname: location.pathname,
    title: document.title,
    h1: h1 ? h1.textContent.trim() : null,
    h1Style: h1Style
      ? {
          fontSize: h1Style.fontSize,
          lineHeight: h1Style.lineHeight,
          fontWeight: h1Style.fontWeight,
          fontFamily: h1Style.fontFamily,
        }
      : null,
    bodyBackground: bodyStyle.backgroundColor,
    bodyColor: bodyStyle.color,
    buttons: [...document.querySelectorAll("button")].map((b) =>
      b.textContent.trim(),
    ),
    links,
    reference: (/Reference:\s*([A-Za-z0-9_-]+)/.exec(body.innerText) ?? [])[1] ?? null,
    robotsNoindex: Boolean(
      document.querySelector('meta[name="robots"][content="noindex"]'),
    ),
    viewport:
      document.querySelector('meta[name="viewport"]')?.getAttribute("content") ??
      null,
    brand: document.querySelector("header a")?.textContent.trim() ?? null,
    primaryNavLinks: [
      ...document.querySelectorAll('nav[aria-label="Primary"] a'),
    ].map((a) => a.textContent.trim()),
    hasSecret: body.innerText.includes(${JSON.stringify(secret)}),
    hasRawStack: /at\s+\w+\s+\(.+:\d+:\d+\)/.test(body.innerText),
    hasDefaultFallback:
      body.innerText.includes("This page couldn't load") ||
      body.innerText.includes("A server error occurred"),
    viewportWidth: window.innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
    pageOverflows: document.documentElement.scrollWidth > window.innerWidth + 1,
  };
})()`;

function assertDesignSystem(probe, label) {
  assert.equal(probe.h1Style.fontSize, "28px", `${label}: page title size`);
  assert.equal(
    probe.h1Style.lineHeight,
    "36px",
    `${label}: page title line height`,
  );
  assert.equal(
    probe.h1Style.fontWeight,
    "600",
    `${label}: page title weight`,
  );
  assert.match(probe.h1Style.fontFamily, /Geist/i, `${label}: Geist font`);
  assert.ok(
    probe.bodyBackground && probe.bodyBackground !== "rgba(0, 0, 0, 0)",
    `${label}: body background`,
  );
  assert.equal(probe.pageOverflows, false, `${label}: horizontal overflow`);
}

function assertNoLeak(probe, label) {
  assert.equal(probe.hasSecret, false, `${label}: secret in body`);
  assert.equal(probe.hasRawStack, false, `${label}: raw stack in body`);
  assert.equal(
    probe.hasDefaultFallback,
    false,
    `${label}: Next.js fallback visible`,
  );
}

function assertSafeAppLogs(cdp, expectedMessage, secret, label) {
  const appLogs = cdp
    .getConsole()
    .filter((message) => message.text.startsWith("[app] "));

  assert.ok(
    appLogs.some((message) => message.text.includes(expectedMessage)),
    `${label}: expected safe app log "${expectedMessage}"`,
  );
  assert.equal(
    appLogs.some((message) => message.text.includes(secret)),
    false,
    `${label}: app log leaks the exception`,
  );
}

describe("UI Slice 2: not-found page and route error boundary", () => {
  let copyRoot;
  let server;

  before(async () => {
    copyRoot = createCopy("route", (root) => {
      const crashDir = path.join(root, "src", "app", "verify-error-crash");
      mkdirSync(crashDir, { recursive: true });
      writeFileSync(
        path.join(crashDir, "page.tsx"),
        `import { headers } from "next/headers";

export const instant = false;

export default async function VerifyErrorCrashPage() {
  await headers();
  throw new Error("TEST_ROUTE_ERROR_SECRET");
}
`,
        "utf8",
      );
    });

    buildCopy(copyRoot, "route-error");
    server = await startServer(copyRoot);
  });

  after(async () => {
    if (server) {
      await stopProcess(server.child);
    }
    if (copyRoot) {
      removeCopySafely(copyRoot);
    }
  });

  it("renders the branded 404 page with working actions", async () => {
    const response = await fetch(
      `http://127.0.0.1:${server.port}/this-route-does-not-exist`,
    );
    assert.equal(response.status, 404);

    const html = await response.text();
    assert.match(html, /<title>Page not found \| LLM Gateway<\/title>/);
    assert.match(html, /Page not found/);
    assert.match(html, /Back to home/);
    assert.match(html, /View request logs/);
    assert.match(html, /<meta[^>]+name="robots"[^>]+noindex/);
    assert.equal(html.includes("TEST_ROUTE_ERROR_SECRET"), false);
    assert.equal(/at\s+\w+\s+\(.+:\d+:\d+\)/.test(html), false);

    // The HTTP assertions above run everywhere. The click-through checks need
    // a browser and are skipped when Chrome cannot be found.
    if (!chromePath) {
      return;
    }

    const cdp = await connectCdp(copyRoot);
    try {
      const pageUrl = `http://127.0.0.1:${server.port}/this-route-does-not-exist`;
      await navigate(cdp, pageUrl, { expectedH1: "Page not found" });

      const probe = await cdp.evaluate(probePage("TEST_404_SECRET"));
      assert.equal(probe.h1, "Page not found");
      assert.equal(probe.robotsNoindex, true);
      assert.deepEqual(probe.links, [
        { text: "Back to home", href: "/", tag: "A" },
        { text: "View request logs", href: "/logs", tag: "A" },
      ]);
      assertDesignSystem(probe, "404 desktop");
      assertNoLeak(probe, "404 desktop");

      await click(cdp, 'main a[href="/"]');
      assert.equal(
        await waitForCondition(
          cdp,
          `location.pathname === "/" && document.querySelector("h1")?.textContent.trim() === "LLM Gateway"`,
          10000,
        ),
        true,
        "Back to home should navigate to /",
      );

      await navigate(cdp, pageUrl, { expectedH1: "Page not found" });
      await click(cdp, 'main a[href="/logs"]');
      assert.equal(
        await waitForCondition(
          cdp,
          `location.pathname === "/sign-in"`,
          15000,
        ),
        true,
        "signed-out View request logs should redirect to /sign-in",
      );
    } finally {
      await cdp.close();
    }
  });

  it(
    "renders the route error boundary without leaking the exception",
    { skip: chromeSkip },
    async () => {
      const cdp = await connectCdp(copyRoot);
      try {
        const url = `http://127.0.0.1:${server.port}/verify-error-crash`;
        await navigate(cdp, url, { expectedH1: "Something went wrong" });

        const probe = await cdp.evaluate(probePage("TEST_ROUTE_ERROR_SECRET"));
        assert.equal(probe.h1, "Something went wrong");
        assert.ok(probe.buttons.includes("Try again"), "Try again action");
        assert.deepEqual(probe.links, [
          { text: "Back to home", href: "/", tag: "A" },
        ]);
        assert.match(
          probe.reference ?? "",
          /^[A-Za-z0-9_-]+$/,
          "digest reference",
        );
        assertDesignSystem(probe, "route error desktop");
        assertNoLeak(probe, "route error desktop");
        assert.equal(
          probe.brand,
          "LLM Gateway",
          "route errors keep the root layout header",
        );
        assert.deepEqual(
          probe.primaryNavLinks,
          [],
          "signed-out header has no primary nav",
        );

        assertSafeAppLogs(
          cdp,
          "[app] unexpected error",
          "TEST_ROUTE_ERROR_SECRET",
          "route error",
        );

        // Retry re-renders the crashing route, so the boundary stays visible.
        await click(cdp, "button");
        await sleep(1200);
        const afterRetry = await cdp.evaluate(
          probePage("TEST_ROUTE_ERROR_SECRET"),
        );
        assert.equal(
          afterRetry.h1,
          "Something went wrong",
          "retry keeps the boundary visible",
        );

        await click(cdp, 'main a[href="/"]');
        assert.equal(
          await waitForCondition(
            cdp,
            `location.pathname === "/" && document.querySelector("h1")?.textContent.trim() === "LLM Gateway"`,
            10000,
          ),
          true,
          "Back to home should recover to /",
        );

        await navigate(cdp, url, {
          width: 390,
          height: 844,
          mobile: true,
          expectedH1: "Something went wrong",
        });
        const mobile = await cdp.evaluate(probePage("TEST_ROUTE_ERROR_SECRET"));
        assertDesignSystem(mobile, "route error mobile");
        assertNoLeak(mobile, "route error mobile");
      } finally {
        await cdp.close();
      }
    },
  );
});

describe(
  "UI Slice 2: global error boundary",
  { skip: chromeSkip },
  () => {
    let copyRoot;
    let server;

    before(async () => {
      copyRoot = createCopy("global", (root) => {
        const navLinksPath = path.join(
          root,
          "src",
          "components",
          "nav-links.tsx",
        );
        const navLinksSource = readFileSync(navLinksPath, "utf8");
        const navLinksNeedle = `export function NavLinks() {
  const pathname = usePathname();`;
        const navLinksReplacement = `export function NavLinks() {
  const pathname = usePathname();

  if (
    typeof window !== "undefined" &&
    window.sessionStorage.getItem("test-global-error-recovered") !== "1"
  ) {
    throw new Error("TEST_GLOBAL_ERROR_SECRET");
  }`;

        assert.equal(
          navLinksSource.includes(navLinksNeedle),
          true,
          "NavLinks crash insertion point not found",
        );
        writeFileSync(
          navLinksPath,
          navLinksSource.replace(navLinksNeedle, navLinksReplacement),
          "utf8",
        );

        // NavLinks now renders only when signed in, but this legacy global-error
        // check runs signed out. Render it in the copy's header so the injected
        // client crash still reaches the root error boundary.
        const siteHeaderPath = path.join(
          root,
          "src",
          "components",
          "site-header.tsx",
        );
        const siteHeaderSource = readFileSync(siteHeaderPath, "utf8");
        const siteHeaderNeedle = `          <Suspense fallback={<HeaderActionsFallback />}>`;
        assert.equal(
          siteHeaderSource.split(siteHeaderNeedle).length - 1,
          1,
          "SiteHeader crash insertion point not unique",
        );
        writeFileSync(
          siteHeaderPath,
          siteHeaderSource.replace(
            siteHeaderNeedle,
            `${siteHeaderNeedle}\n            <NavLinks />`,
          ),
          "utf8",
        );

        // Arm recovery only after the global-error UI has actually mounted.
        // This keeps the first render failing (so the boundary shows) while
        // letting "Try again" and the full-document home link recover.
        const globalErrorPath = path.join(
          root,
          "src",
          "app",
          "global-error.tsx",
        );
        const globalErrorSource = readFileSync(globalErrorPath, "utf8");
        const globalErrorNeedle = "  }, [error]);";
        const globalErrorReplacement = `    window.sessionStorage.setItem(
      "test-global-error-recovered",
      "1",
    );
  }, [error]);`;

        assert.equal(
          globalErrorSource.split(globalErrorNeedle).length - 1,
          1,
          "global-error recovery insertion point not unique",
        );
        writeFileSync(
          globalErrorPath,
          globalErrorSource.replace(
            globalErrorNeedle,
            globalErrorReplacement,
          ),
          "utf8",
        );
      });

      buildCopy(copyRoot, "global-error");
      server = await startServer(copyRoot);
    });

    after(async () => {
      if (server) {
        await stopProcess(server.child);
      }
      if (copyRoot) {
        removeCopySafely(copyRoot);
      }
    });

    it("renders the standalone global error document", async () => {
      const cdp = await connectCdp(copyRoot);
      try {
        const url = `http://127.0.0.1:${server.port}/`;
        await navigate(cdp, url, { expectedH1: "Something went wrong" });

        const probe = await cdp.evaluate(probePage("TEST_GLOBAL_ERROR_SECRET"));
        assert.equal(probe.title, "Something went wrong | LLM Gateway");
        assert.equal(probe.h1, "Something went wrong");
        assert.ok(probe.buttons.includes("Try again"), "Try again action");
        assert.deepEqual(probe.links, [
          { text: "Back to home", href: "/", tag: "A" },
        ]);
        assert.equal(probe.brand, "LLM Gateway", "standalone brand header");
        assert.deepEqual(
          probe.primaryNavLinks,
          [],
          "global error does not depend on the root layout nav",
        );
        assert.equal(probe.viewport, "width=device-width, initial-scale=1");
        assertDesignSystem(probe, "global error desktop");
        assertNoLeak(probe, "global error desktop");

        assertSafeAppLogs(
          cdp,
          "[app] global error",
          "TEST_GLOBAL_ERROR_SECRET",
          "global error",
        );

        // The sessionStorage guard allows retry to recover instead of looping.
        await click(cdp, "button");
        assert.equal(
          await waitForCondition(
            cdp,
            `location.pathname === "/" && document.querySelector("h1")?.textContent.trim() === "LLM Gateway"`,
            15000,
          ),
          true,
          "Try again should recover to /",
        );

        // Re-trigger, then verify the standalone full-document home link.
        await cdp.evaluate(
          `sessionStorage.removeItem("test-global-error-recovered")`,
        );
        await navigate(cdp, url, { expectedH1: "Something went wrong" });
        await click(cdp, 'main a[href="/"]');
        assert.equal(
          await waitForCondition(
            cdp,
            `location.pathname === "/" && document.querySelector("h1")?.textContent.trim() === "LLM Gateway"`,
            15000,
          ),
          true,
          "Back to home should recover to /",
        );

        // Mobile readability.
        await cdp.evaluate(
          `sessionStorage.removeItem("test-global-error-recovered")`,
        );
        await navigate(cdp, url, {
          width: 390,
          height: 844,
          mobile: true,
          expectedH1: "Something went wrong",
        });
        const mobile = await cdp.evaluate(probePage("TEST_GLOBAL_ERROR_SECRET"));
        assertDesignSystem(mobile, "global error mobile");
        assertNoLeak(mobile, "global error mobile");
      } finally {
        await cdp.close();
      }
    });
  },
);
