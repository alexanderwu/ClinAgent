import { studySchema } from "./api/types.ts";
import type { StudyRow } from "./db/schema.ts";

/**
 * ClinicalTrials.gov dates may be partial: "2024", "2024-05", or
 * "2024-05-17". Normalize to a full ISO date (first day of the missing
 * month/day) so they fit a Postgres `date` column.
 */
export function normalizeDate(raw: string | undefined): string | null {
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  if (/^\d{4}-\d{2}$/.test(raw)) return `${raw}-01`;
  if (/^\d{4}$/.test(raw)) return `${raw}-01-01`;
  return null;
}

export class StudyParseError extends Error {
  constructor(
    message: string,
    readonly nctId?: string,
  ) {
    super(message);
    this.name = "StudyParseError";
  }
}

/**
 * Parse one raw study record (API v2 / bulk JSON shape) into a `studies` row.
 * Throws StudyParseError for records that can't be stored (no NCT ID or no
 * last-update date); tolerates everything else being absent.
 */
export function parseStudy(rawStudy: unknown): StudyRow {
  const result = studySchema.safeParse(rawStudy);
  if (!result.success) {
    const maybeId = (rawStudy as any)?.protocolSection?.identificationModule
      ?.nctId;
    throw new StudyParseError(
      `Invalid study record: ${result.error.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; ")}`,
      typeof maybeId === "string" ? maybeId : undefined,
    );
  }
  const study = result.data;
  const proto = study.protocolSection;
  const ident = proto.identificationModule;
  const status = proto.statusModule;
  const design = proto.designModule;

  const lastUpdatePosted = normalizeDate(
    status?.lastUpdatePostDateStruct?.date,
  );
  if (!lastUpdatePosted) {
    throw new StudyParseError(
      `Study ${ident.nctId} has no lastUpdatePostDate; cannot track freshness`,
      ident.nctId,
    );
  }

  return {
    nctId: ident.nctId,
    raw: rawStudy,
    briefTitle: ident.briefTitle ?? null,
    officialTitle: ident.officialTitle ?? null,
    overallStatus: status?.overallStatus ?? null,
    phase: design?.phases ?? null,
    conditions: proto.conditionsModule?.conditions ?? null,
    studyType: design?.studyType ?? null,
    enrollment: design?.enrollmentInfo?.count ?? null,
    startDate: normalizeDate(status?.startDateStruct?.date),
    completionDate: normalizeDate(status?.completionDateStruct?.date),
    lastUpdatePosted,
  };
}
