import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

registerHooks({
  resolve(specifier, context, nextResolve) {
    let candidate = null;

    if (specifier.startsWith("@/")) {
      candidate = path.join(projectRoot, "src", specifier.slice(2));
    } else if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith("file:")
    ) {
      const parentPath = fileURLToPath(context.parentURL);
      if (parentPath.startsWith(path.join(projectRoot, "src"))) {
        candidate = path.resolve(path.dirname(parentPath), specifier);
      }
    }

    if (candidate) {
      const options = [
        candidate,
        `${candidate}.ts`,
        path.join(candidate, "index.ts"),
      ];
      for (const option of options) {
        if (existsSync(option) && !option.endsWith(path.sep)) {
          const resolved = option.endsWith(".ts") ? option : `${option}.ts`;
          if (existsSync(resolved)) {
            return {
              url: pathToFileURL(resolved).href,
              shortCircuit: true,
            };
          }
        }
      }
    }

    return nextResolve(specifier, context);
  },
});

const {
  DASHBOARD_RANGES,
  DEFAULT_DASHBOARD_RANGE,
  dashboardRangeDays,
  getDashboardPeriods,
  parseDashboardRange,
} = await import("../../src/lib/dashboard/range.ts");
const { toIstDateString } = await import("../../src/lib/logs/filters.ts");
const { DASHBOARD_EMPTY_MESSAGE } = await import(
  "../../src/lib/dashboard/format.ts"
);

describe("dashboard empty state copy (pure)", () => {
  it("uses the exact required copy for an empty dashboard", () => {
    assert.equal(
      DASHBOARD_EMPTY_MESSAGE,
      "No requests in this period. Create an API key on /keys and send your first request.",
    );
  });
});

describe("dashboard range parsing (pure)", () => {
  it("accepts only 7d, 30d and 90d and defaults everything else to 30d", () => {
    assert.deepEqual([...DASHBOARD_RANGES], ["7d", "30d", "90d"]);
    assert.equal(DEFAULT_DASHBOARD_RANGE, "30d");

    for (const valid of ["7d", "30d", "90d"]) {
      assert.equal(parseDashboardRange(valid), valid);
    }

    for (const invalid of [
      undefined,
      "",
      "   ",
      "7",
      "14d",
      "90",
      "7D",
      "30d ",
      "range=7d",
      ["14d", "7d"],
    ]) {
      assert.equal(parseDashboardRange(invalid), "30d", `invalid: ${invalid}`);
    }

    assert.equal(parseDashboardRange(["7d", "90d"]), "7d");
    assert.equal(parseDashboardRange(" 90d "), "90d");
  });

  it("maps ranges to day counts", () => {
    assert.equal(dashboardRangeDays("7d"), 7);
    assert.equal(dashboardRangeDays("30d"), 30);
    assert.equal(dashboardRangeDays("90d"), 90);
  });
});

describe("dashboard IST periods (pure)", () => {
  it("uses IST calendar days including today", () => {
    // 2026-12-29 12:00 IST = 06:30 UTC.
    const now = new Date("2026-12-29T06:30:00.000Z");
    assert.equal(toIstDateString(now), "2026-12-29");

    const periods7 = getDashboardPeriods("7d", now);
    assert.equal(periods7.today, "2026-12-29");
    assert.equal(periods7.days, 7);
    assert.equal(periods7.current.fromDate, "2026-12-23");
    assert.equal(periods7.current.toDate, "2026-12-29");
    assert.equal(
      periods7.current.start.toISOString(),
      "2026-12-22T18:30:00.000Z",
    );
    assert.equal(periods7.current.endExclusive.toISOString(), now.toISOString());

    assert.equal(periods7.previous.fromDate, "2026-12-16");
    assert.equal(periods7.previous.toDate, "2026-12-22");
    assert.equal(
      periods7.previous.start.toISOString(),
      "2026-12-15T18:30:00.000Z",
    );
    assert.equal(
      periods7.previous.endExclusive.toISOString(),
      "2026-12-22T06:30:00.000Z",
    );

    const periods30 = getDashboardPeriods("30d", now);
    assert.equal(periods30.current.fromDate, "2026-11-30");
    assert.equal(periods30.current.toDate, "2026-12-29");
    assert.equal(periods30.previous.fromDate, "2026-10-31");
    assert.equal(periods30.previous.toDate, "2026-11-29");

    const periods90 = getDashboardPeriods("90d", now);
    assert.equal(periods90.current.fromDate, "2026-10-01");
    assert.equal(periods90.previous.fromDate, "2026-07-03");
    assert.equal(periods90.previous.toDate, "2026-09-30");
  });

  it("keeps the same IST day at 23:59 IST but rolls at 00:01 IST next day", () => {
    const lateSameDay = new Date("2026-12-29T23:59:00+05:30");
    const justAfterMidnight = new Date("2026-12-30T00:01:00+05:30");

    assert.equal(toIstDateString(lateSameDay), "2026-12-29");
    assert.equal(toIstDateString(justAfterMidnight), "2026-12-30");

    const latePeriods = getDashboardPeriods("7d", lateSameDay);
    const nextDayPeriods = getDashboardPeriods("7d", justAfterMidnight);

    assert.equal(latePeriods.current.fromDate, "2026-12-23");
    assert.equal(latePeriods.current.toDate, "2026-12-29");
    assert.equal(nextDayPeriods.current.fromDate, "2026-12-24");
    assert.equal(nextDayPeriods.current.toDate, "2026-12-30");

    // The 00:01 IST instant is 18:31 UTC the previous UTC day, which must
    // still map to the next IST calendar day.
    assert.equal(
      nextDayPeriods.current.start.toISOString(),
      "2026-12-23T18:30:00.000Z",
    );
    assert.equal(
      nextDayPeriods.previous.start.toISOString(),
      "2026-12-16T18:30:00.000Z",
    );
    assert.equal(
      nextDayPeriods.previous.endExclusive.toISOString(),
      "2026-12-22T18:31:00.000Z",
    );
    assert.equal(nextDayPeriods.previous.fromDate, "2026-12-17");
    assert.equal(nextDayPeriods.previous.toDate, "2026-12-23");
  });

  it("makes the previous period like-for-like, including at the IST day boundary", () => {
    const midday = new Date("2026-12-29T12:00:00+05:30");
    const periods = getDashboardPeriods("7d", midday);
    assert.equal(
      midday.getTime() - periods.previous.endExclusive.getTime(),
      7 * 24 * 60 * 60 * 1000,
    );
    assert.equal(
      periods.current.start.getTime() - periods.previous.start.getTime(),
      7 * 24 * 60 * 60 * 1000,
    );
    assert.equal(
      periods.current.endExclusive.getTime() - periods.current.start.getTime(),
      periods.previous.endExclusive.getTime() -
        periods.previous.start.getTime(),
    );

    const justAfterMidnight = new Date("2026-12-30T00:01:00+05:30");
    const boundary = getDashboardPeriods("7d", justAfterMidnight);
    assert.equal(
      boundary.previous.start.toISOString(),
      "2026-12-16T18:30:00.000Z",
    );
    assert.equal(
      boundary.previous.endExclusive.toISOString(),
      "2026-12-22T18:31:00.000Z",
    );

    const exactMidnight = new Date("2026-12-30T00:00:00+05:30");
    const midnight = getDashboardPeriods("7d", exactMidnight);
    assert.equal(
      midnight.current.start.toISOString(),
      "2026-12-23T18:30:00.000Z",
    );
    assert.equal(
      midnight.previous.start.toISOString(),
      "2026-12-16T18:30:00.000Z",
    );
    assert.equal(
      midnight.previous.endExclusive.toISOString(),
      "2026-12-22T18:30:00.000Z",
    );
    assert.equal(midnight.previous.toDate, "2026-12-22");
  });

  it("places boundary instants in the right current/previous window", () => {
    const now = new Date("2026-12-29T12:00:00+05:30");
    const periods = getDashboardPeriods("7d", now);

    const inCurrent = (instant) =>
      instant >= periods.current.start &&
      instant < periods.current.endExclusive;
    const inPrevious = (instant) =>
      instant >= periods.previous.start &&
      instant < periods.previous.endExclusive;

    assert.equal(inCurrent(new Date("2026-12-23T00:01:00+05:30")), true);
    assert.equal(inCurrent(new Date("2026-12-22T23:59:00+05:30")), false);
    assert.equal(
      inPrevious(new Date("2026-12-22T11:59:00+05:30")),
      true,
    );
    assert.equal(
      inPrevious(new Date("2026-12-22T12:00:00+05:30")),
      false,
    );
    assert.equal(
      inPrevious(new Date("2026-12-22T23:59:00+05:30")),
      false,
    );
    assert.equal(inPrevious(new Date("2026-12-16T00:00:00+05:30")), true);
    assert.equal(inPrevious(new Date("2026-12-15T23:59:00+05:30")), false);
    assert.equal(inCurrent(now), false);
  });

  it("computes the IST calendar month-to-date window including month rollover", () => {
    const dec = getDashboardPeriods(
      "30d",
      new Date("2026-12-29T12:00:00+05:30"),
    );
    assert.equal(dec.monthToDate.fromDate, "2026-12-01");
    assert.equal(dec.monthToDate.toDate, "2026-12-29");
    assert.equal(
      dec.monthToDate.start.toISOString(),
      "2026-11-30T18:30:00.000Z",
    );

    // 2026-01-01 00:01 IST is still 2025-12-31 in UTC.
    const jan = getDashboardPeriods(
      "7d",
      new Date("2026-01-01T00:01:00+05:30"),
    );
    assert.equal(jan.today, "2026-01-01");
    assert.equal(jan.current.fromDate, "2025-12-26");
    assert.equal(jan.previous.fromDate, "2025-12-19");
    assert.equal(jan.previous.toDate, "2025-12-25");
    assert.equal(jan.monthToDate.fromDate, "2026-01-01");
    assert.equal(
      jan.monthToDate.start.toISOString(),
      "2025-12-31T18:30:00.000Z",
    );
  });
});
