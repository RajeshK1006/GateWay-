import { execFileSync } from "node:child_process";
import { defineConfig, devices } from "@playwright/test";
import { E2E_AUTH_STATE_PATH } from "./e2e/auth-state";

const PORT = 3100;
const BASE_URL = `http://localhost:${PORT}`;

/**
 * Next.js allows only one `next dev` server per project directory, and a
 * different port does not bypass that restriction. Refuse to start Playwright
 * while another dev server is running so the suite cannot hit a lock error
 * halfway through a run.
 *
 * The check runs when this config loads, before Playwright's `webServer` starts
 * its own `next dev` process.
 */
function assertNoOtherDevServer(): void {
  const projectRoot = process.cwd().replace(/\\/g, "/").toLowerCase();

  let commandLines: string[] = [];

  try {
    if (process.platform === "win32") {
      const output = execFileSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Select-Object -ExpandProperty CommandLine",
        ],
        { encoding: "utf8", windowsHide: true },
      );

      commandLines = output.split(/\r?\n/).filter(Boolean);
    } else {
      const output = execFileSync("ps", ["-eo", "command="], {
        encoding: "utf8",
      });

      commandLines = output.split(/\r?\n/).filter(Boolean);
    }
  } catch {
    // Process inspection is best-effort. The `webServer` start below still
    // fails clearly if Next.js detects an existing dev server in this repo.
    return;
  }

  const otherDevServer = commandLines.find((line) => {
    const normalized = line.replace(/\\/g, "/").toLowerCase();

    return (
      normalized.includes(projectRoot) &&
      /next\/dist\/bin\/next/i.test(normalized) &&
      /(^|\s)dev(\s|$)/i.test(normalized)
    );
  });

  if (otherDevServer) {
    throw new Error(
      "Another `next dev` server is running in this repository.\n" +
        "Stop it before running Playwright. A different port does not bypass " +
        "Next.js's one-dev-server-per-project restriction.",
    );
  }
}

// Playwright loads this config in both the main process and each worker. The
// worker starts after `webServer` has launched the suite's own `next dev`
// process, so only the main process should perform the pre-flight check.
if (process.env.TEST_WORKER_INDEX === undefined) {
  assertNoOtherDevServer();
}

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: {
    timeout: 10_000,
  },
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: "playwright-report" }],
  ],
  outputDir: "test-results",
  use: {
    baseURL: BASE_URL,
    storageState: E2E_AUTH_STATE_PATH,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    {
      name: "desktop-chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 1000 },
      },
    },
    {
      name: "mobile-chromium",
      use: {
        ...devices["Pixel 5"],
      },
    },
  ],
  webServer: {
    command: `npm run dev -- --port ${PORT}`,
    url: BASE_URL,
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: "pipe",
    stderr: "pipe",
  },
});
