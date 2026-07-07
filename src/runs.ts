import { and, desc, eq, sql as sqlTag } from "drizzle-orm";
import { db } from "./db/client.ts";
import { ingestionRuns, type IngestionRun } from "./db/schema.ts";

export type RunKind = "sample" | "bulk" | "incremental";

export async function startRun(
  kind: RunKind,
  params: Record<string, unknown> = {},
): Promise<IngestionRun> {
  const [run] = await db
    .insert(ingestionRuns)
    .values({ kind, params })
    .returning();
  if (!run) throw new Error("Failed to create ingestion run");
  return run;
}

/** Persist per-page progress so a crashed run can resume from its pageToken. */
export async function recordProgress(
  runId: number,
  update: {
    pageToken?: string | null;
    studiesFetched: number;
    studiesUpserted: number;
    cutoffDate?: string | null;
  },
): Promise<void> {
  await db
    .update(ingestionRuns)
    .set({
      pageToken: update.pageToken ?? null,
      studiesFetched: update.studiesFetched,
      studiesUpserted: update.studiesUpserted,
      ...(update.cutoffDate !== undefined
        ? { cutoffDate: update.cutoffDate }
        : {}),
    })
    .where(eq(ingestionRuns.id, runId));
}

export async function finishRun(
  runId: number,
  outcome:
    | { status: "succeeded"; cutoffDate: string | null }
    | { status: "failed"; error: string },
): Promise<void> {
  await db
    .update(ingestionRuns)
    .set({
      status: outcome.status,
      finishedAt: sqlTag`now()`,
      ...(outcome.status === "succeeded"
        ? { cutoffDate: outcome.cutoffDate, pageToken: null, error: null }
        : { error: outcome.error }),
    })
    .where(eq(ingestionRuns.id, runId));
}

/** Most recent interrupted (running/failed) run of a kind, for --resume. */
export async function findResumableRun(
  kind: RunKind,
): Promise<IngestionRun | undefined> {
  const rows = await db
    .select()
    .from(ingestionRuns)
    .where(eq(ingestionRuns.kind, kind))
    .orderBy(desc(ingestionRuns.id))
    .limit(1);
  const latest = rows[0];
  if (!latest || latest.status === "succeeded" || !latest.pageToken) {
    return undefined;
  }
  return latest;
}

/** Cutoff of the most recent successful run: the incremental high-water mark. */
export async function lastSuccessfulCutoff(): Promise<string | undefined> {
  const rows = await db
    .select({ cutoffDate: ingestionRuns.cutoffDate })
    .from(ingestionRuns)
    .where(
      and(
        eq(ingestionRuns.status, "succeeded"),
        sqlTag`${ingestionRuns.cutoffDate} IS NOT NULL`,
      ),
    )
    .orderBy(desc(ingestionRuns.id))
    .limit(1);
  return rows[0]?.cutoffDate ?? undefined;
}

/** Reopen an interrupted run so progress continues on the same row. */
export async function reopenRun(runId: number): Promise<void> {
  await db
    .update(ingestionRuns)
    .set({ status: "running", finishedAt: null, error: null })
    .where(eq(ingestionRuns.id, runId));
}
