import path from "node:path";

export const E2E_AUTH_STATE_PATH = path.join(
  process.cwd(),
  "test-results",
  ".auth",
  "clerk-user.json",
);
