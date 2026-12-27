import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { describe, it } from "node:test";
import {
  generateApiKey,
  hashApiKey,
} from "../../src/lib/keys/generate.ts";
import {
  API_KEY_NAME_MAX_LENGTH,
  isValidApiKeyId,
  parseCreateApiKeyInput,
} from "../../src/lib/keys/validation.ts";

const KEY_FORMAT = /^gw_live_[A-Za-z0-9_-]{43}$/;
const HEX_64 = /^[0-9a-f]{64}$/;
const TEAM_ID = "123e4567-e89b-42d3-a456-426614174000";

describe("API key generation and validation (pure)", () => {
  it("generates keys in the gw_live_ format with the expected length", () => {
    const { key } = generateApiKey();

    assert.match(key, KEY_FORMAT);
    assert.equal(key.length, 8 + 43);
    assert.equal(key.startsWith("gw_live_"), true);
  });

  it("uses the first 12 characters as the display prefix", () => {
    const { key, prefix } = generateApiKey();

    assert.equal(prefix, key.slice(0, 12));
    assert.equal(prefix.length, 12);
    assert.equal(prefix.startsWith("gw_live_"), true);
  });

  it("stores sha256(key) as 64 lowercase hex characters", () => {
    const { key, hash } = generateApiKey();
    const expected = createHash("sha256").update(key).digest("hex");

    assert.equal(hash, expected);
    assert.match(hash, HEX_64);
    assert.equal(hashApiKey(key), hash);
  });

  it("generates unique keys and hashes across 1000 calls", () => {
    const keys = new Set();
    const hashes = new Set();

    for (let index = 0; index < 1000; index += 1) {
      const { key, hash } = generateApiKey();
      assert.match(key, KEY_FORMAT);
      keys.add(key);
      hashes.add(hash);
    }

    assert.equal(keys.size, 1000);
    assert.equal(hashes.size, 1000);
  });

  it("parses a valid team id and trims the optional name", () => {
    const result = parseCreateApiKeyInput({
      teamId: ` ${TEAM_ID} `,
      name: "  Production  ",
    });

    assert.equal(result.success, true);
    assert.deepEqual(result.data, {
      teamId: TEAM_ID,
      name: "Production",
    });
  });

  it("treats a missing, blank or non-string name as null", () => {
    for (const raw of [
      { teamId: TEAM_ID },
      { teamId: TEAM_ID, name: "" },
      { teamId: TEAM_ID, name: "   " },
      { teamId: TEAM_ID, name: null },
      { teamId: TEAM_ID, name: 42 },
    ]) {
      const result = parseCreateApiKeyInput(raw);
      assert.equal(result.success, true);
      assert.deepEqual(result.data, { teamId: TEAM_ID, name: null });
    }
  });

  it("accepts a name exactly at the maximum length", () => {
    const name = "k".repeat(API_KEY_NAME_MAX_LENGTH);
    const result = parseCreateApiKeyInput({ teamId: TEAM_ID, name });

    assert.equal(result.success, true);
    assert.equal(result.data.name, name);
  });

  it("rejects names longer than 60 characters after trimming", () => {
    const result = parseCreateApiKeyInput({
      teamId: TEAM_ID,
      name: `  ${"k".repeat(API_KEY_NAME_MAX_LENGTH + 1)}  `,
    });

    assert.equal(result.success, false);
    assert.equal(
      result.fieldErrors.name,
      `Key name must be ${API_KEY_NAME_MAX_LENGTH} characters or fewer.`,
    );
    assert.equal(result.fieldErrors.teamId, undefined);
  });

  it("requires a valid uuid team id", () => {
    for (const teamId of [
      undefined,
      null,
      "",
      "   ",
      42,
      "not-a-uuid",
      "123e4567-e89b-42d3-a456-42661417400",
      "123e4567-e89b-42d3-a456-4266141740000",
      "123e4567e89b42d3a456426614174000",
    ]) {
      const result = parseCreateApiKeyInput({ teamId, name: "Key" });
      assert.equal(result.success, false, `expected ${String(teamId)} rejected`);
      assert.equal(result.fieldErrors.teamId, "Select a team.");
      assert.equal(result.fieldErrors.name, undefined);
    }
  });

  it("reports team and name field errors together", () => {
    const result = parseCreateApiKeyInput({
      teamId: "bad",
      name: "x".repeat(API_KEY_NAME_MAX_LENGTH + 1),
    });

    assert.equal(result.success, false);
    assert.deepEqual(result.fieldErrors, {
      teamId: "Select a team.",
      name: `Key name must be ${API_KEY_NAME_MAX_LENGTH} characters or fewer.`,
    });
  });

  it("validates API key ids for revoke form input", () => {
    assert.equal(isValidApiKeyId(TEAM_ID), true);
    assert.equal(isValidApiKeyId(` ${TEAM_ID.toUpperCase()} `), true);
    assert.equal(isValidApiKeyId("not-a-uuid"), false);
    assert.equal(isValidApiKeyId(""), false);
  });

  it("hashApiKey hashes arbitrary strings deterministically", () => {
    const value = `gw_live_${randomBytes(8).toString("base64url")}`;
    assert.equal(hashApiKey(value), hashApiKey(value));
    assert.equal(
      hashApiKey(value),
      createHash("sha256").update(value).digest("hex"),
    );
    assert.equal(hashApiKey(value) === hashApiKey(`${value}x`), false);
  });
});
