import {
  bigint,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

export const studies = pgTable(
  "studies",
  {
    nctId: text("nct_id").primaryKey(),
    // Full study record as returned by the API; reprocessable source of truth.
    raw: jsonb("raw").notNull(),
    briefTitle: text("brief_title"),
    officialTitle: text("official_title"),
    overallStatus: text("overall_status"),
    phase: text("phase").array(),
    conditions: text("conditions").array(),
    studyType: text("study_type"),
    enrollment: integer("enrollment"),
    startDate: date("start_date"),
    completionDate: date("completion_date"),
    // Drives incremental sync.
    lastUpdatePosted: date("last_update_posted").notNull(),
    ingestedAt: timestamp("ingested_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("studies_last_update_posted_idx").on(table.lastUpdatePosted),
    index("studies_conditions_idx").using("gin", table.conditions),
  ],
);

export const ingestionRuns = pgTable("ingestion_runs", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  kind: text("kind").notNull(), // 'sample' | 'bulk' | 'incremental'
  startedAt: timestamp("started_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  status: text("status").notNull().default("running"), // running | succeeded | failed
  // High-water mark for incremental sync: max last_update_posted seen.
  cutoffDate: date("cutoff_date"),
  // Last processed API pageToken, persisted so a crashed run can resume.
  pageToken: text("page_token"),
  // CLI parameters of the run (limit, cond, ...), for resume compatibility checks.
  params: jsonb("params"),
  studiesFetched: integer("studies_fetched").default(0),
  studiesUpserted: integer("studies_upserted").default(0),
  error: text("error"),
});

export type StudyRow = typeof studies.$inferInsert;
export type IngestionRun = typeof ingestionRuns.$inferSelect;
