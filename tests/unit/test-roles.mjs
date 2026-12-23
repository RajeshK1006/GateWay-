import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  normalizeRole,
  requireValidRole,
  ROLES,
} from "../../src/lib/auth/roles.ts";

describe("membership role normalization (pure)", () => {
  it("normalizes case and surrounding whitespace", () => {
    assert.equal(normalizeRole(" Owner "), "owner");
    assert.equal(normalizeRole("TEAM_LEAD"), "team_lead");
    assert.equal(normalizeRole("  Team_Lead  "), "team_lead");
    assert.equal(normalizeRole(ROLES.OWNER), "owner");
    assert.equal(normalizeRole(ROLES.TEAM_LEAD), "team_lead");
  });

  it("accepts only normalized owner and team_lead on write", () => {
    assert.equal(requireValidRole(" Owner "), "owner");
    assert.equal(requireValidRole("TEAM_LEAD"), "team_lead");
    assert.equal(requireValidRole(ROLES.OWNER), "owner");
    assert.equal(requireValidRole(ROLES.TEAM_LEAD), "team_lead");
  });

  it("rejects any other role on write", () => {
    for (const value of ["admin", "Owner!", "", "   ", null, undefined]) {
      assert.throws(
        () => requireValidRole(value),
        /Invalid membership role/,
        `expected ${String(value)} to be rejected`,
      );
    }
  });
});
