import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { normalizeDate, parseStudy, StudyParseError } from "../src/parse.ts";

function fixture(name: string): unknown {
  return JSON.parse(
    readFileSync(join(import.meta.dirname, "fixtures", name), "utf8"),
  );
}

describe("normalizeDate", () => {
  it("keeps full dates", () => {
    expect(normalizeDate("2024-05-17")).toBe("2024-05-17");
  });
  it("pads month-precision dates to the first of the month", () => {
    expect(normalizeDate("2021-03")).toBe("2021-03-01");
  });
  it("pads year-precision dates to January 1st", () => {
    expect(normalizeDate("2026")).toBe("2026-01-01");
  });
  it("returns null for missing or malformed input", () => {
    expect(normalizeDate(undefined)).toBeNull();
    expect(normalizeDate("")).toBeNull();
    expect(normalizeDate("May 2024")).toBeNull();
  });
});

describe("parseStudy", () => {
  it("parses a completed interventional study with results", () => {
    const raw = fixture("interventional-completed-results.json");
    const row = parseStudy(raw);
    expect(row.nctId).toBe("NCT04280705");
    expect(row.briefTitle).toBe("Adaptive COVID-19 Treatment Trial (ACTT)");
    expect(row.officialTitle).toMatch(/^A Multicenter, Adaptive/);
    expect(row.overallStatus).toBe("COMPLETED");
    expect(row.phase).toEqual(["PHASE3"]);
    expect(row.conditions).toEqual(["COVID-19"]);
    expect(row.studyType).toBe("INTERVENTIONAL");
    expect(row.enrollment).toBe(1062);
    expect(row.startDate).toBe("2020-02-21");
    expect(row.completionDate).toBe("2020-05-21");
    expect(row.lastUpdatePosted).toBe("2021-04-28");
    // Raw record is stored untouched, including sections we don't extract.
    expect(row.raw).toBe(raw);
    expect((row.raw as any).resultsSection).toBeDefined();
  });

  it("parses a withdrawn study with no start/completion dates", () => {
    const row = parseStudy(fixture("withdrawn-no-dates.json"));
    expect(row.nctId).toBe("NCT03000001");
    expect(row.overallStatus).toBe("WITHDRAWN");
    expect(row.phase).toEqual(["PHASE1", "PHASE2"]);
    expect(row.enrollment).toBe(0);
    expect(row.startDate).toBeNull();
    expect(row.completionDate).toBeNull();
    expect(row.officialTitle).toBeNull();
    expect(row.lastUpdatePosted).toBe("2019-08-14");
  });

  it("normalizes partial protocol dates", () => {
    const row = parseStudy(fixture("partial-dates.json"));
    expect(row.startDate).toBe("2021-03-01");
    expect(row.completionDate).toBe("2026-01-01");
    expect(row.lastUpdatePosted).toBe("2026-01-07");
  });

  it("parses a minimal observational record", () => {
    const row = parseStudy(fixture("observational-minimal.json"));
    expect(row.nctId).toBe("NCT05600003");
    expect(row.studyType).toBe("OBSERVATIONAL");
    expect(row.phase).toBeNull();
    expect(row.conditions).toBeNull();
    expect(row.enrollment).toBeNull();
    expect(row.lastUpdatePosted).toBe("2023-11-02");
  });

  it("rejects a record without a lastUpdatePostDate", () => {
    expect(() => parseStudy(fixture("invalid-no-last-update.json"))).toThrow(
      StudyParseError,
    );
    try {
      parseStudy(fixture("invalid-no-last-update.json"));
    } catch (err) {
      expect((err as StudyParseError).nctId).toBe("NCT09900004");
    }
  });

  it("rejects records that are not study-shaped", () => {
    expect(() => parseStudy({})).toThrow(StudyParseError);
    expect(() => parseStudy(null)).toThrow(StudyParseError);
    expect(() =>
      parseStudy({
        protocolSection: { identificationModule: { nctId: "not-an-nct-id" } },
      }),
    ).toThrow(StudyParseError);
  });
});
