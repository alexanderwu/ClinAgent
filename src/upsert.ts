import { sql as sqlTag } from "drizzle-orm";
import { db } from "./db/client.ts";
import { studies, type StudyRow } from "./db/schema.ts";

/**
 * Batched upsert keyed on nct_id. Idempotent: re-running with the same
 * records is safe; existing rows are refreshed and updated_at bumped.
 */
export async function upsertStudies(rows: StudyRow[]): Promise<number> {
  if (rows.length === 0) return 0;
  // The API can return the same study twice across page boundaries; Postgres
  // rejects duplicate keys within a single ON CONFLICT statement, so dedupe.
  const byId = new Map(rows.map((r) => [r.nctId, r]));
  const deduped = [...byId.values()];

  await db
    .insert(studies)
    .values(deduped)
    .onConflictDoUpdate({
      target: studies.nctId,
      set: {
        raw: sqlTag`excluded.raw`,
        briefTitle: sqlTag`excluded.brief_title`,
        officialTitle: sqlTag`excluded.official_title`,
        overallStatus: sqlTag`excluded.overall_status`,
        phase: sqlTag`excluded.phase`,
        conditions: sqlTag`excluded.conditions`,
        studyType: sqlTag`excluded.study_type`,
        enrollment: sqlTag`excluded.enrollment`,
        startDate: sqlTag`excluded.start_date`,
        completionDate: sqlTag`excluded.completion_date`,
        lastUpdatePosted: sqlTag`excluded.last_update_posted`,
        updatedAt: sqlTag`now()`,
      },
    });
  return deduped.length;
}
