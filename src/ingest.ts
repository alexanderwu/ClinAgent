import { iterateStudyPages, type StudiesQuery } from "./api/client.ts";
import { config } from "./config.ts";
import type { StudyRow } from "./db/schema.ts";
import { parseStudy, StudyParseError } from "./parse.ts";
import {
  finishRun,
  findResumableRun,
  recordProgress,
  reopenRun,
  startRun,
  type RunKind,
} from "./runs.ts";
import { upsertStudies } from "./upsert.ts";

export interface IngestResult {
  runId: number;
  fetched: number;
  upserted: number;
  skipped: number;
  cutoffDate: string | null;
}

function maxDate(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return a >= b ? a : b;
}

/** Parse a batch of raw records, logging and counting unparseable ones. */
export function parseBatch(rawStudies: unknown[]): {
  rows: StudyRow[];
  skipped: number;
} {
  const rows: StudyRow[] = [];
  let skipped = 0;
  for (const raw of rawStudies) {
    try {
      rows.push(parseStudy(raw));
    } catch (err) {
      if (err instanceof StudyParseError) {
        skipped++;
        console.warn(`  skipping record${err.nctId ? ` ${err.nctId}` : ""}: ${err.message}`);
      } else {
        throw err;
      }
    }
  }
  return { rows, skipped };
}

/**
 * Shared API-driven ingest loop for `sample` and `sync`: pages through
 * /studies, upserting each page and persisting the pageToken so an
 * interrupted run can resume where it left off.
 */
export async function ingestFromApi(options: {
  kind: RunKind;
  query: StudiesQuery;
  limit?: number | undefined;
  resume?: boolean | undefined;
}): Promise<IngestResult> {
  const { kind, query, limit } = options;

  let runId: number;
  let fetched = 0;
  let upserted = 0;
  let skipped = 0;
  let cutoffDate: string | null = null;
  let pageToken: string | undefined;

  const resumable = options.resume ? await findResumableRun(kind) : undefined;
  if (resumable) {
    runId = resumable.id;
    fetched = resumable.studiesFetched ?? 0;
    upserted = resumable.studiesUpserted ?? 0;
    cutoffDate = resumable.cutoffDate;
    pageToken = resumable.pageToken ?? undefined;
    await reopenRun(runId);
    console.log(
      `Resuming run #${runId} from pageToken=${pageToken} (${fetched} studies already fetched)`,
    );
  } else {
    if (options.resume) {
      console.log("No interrupted run with saved progress found; starting fresh.");
    }
    const run = await startRun(kind, { ...query, limit });
    runId = run.id;
  }

  try {
    let totalLogged = false;
    const pageSize =
      limit !== undefined && query.pageSize === undefined
        ? Math.min(limit, config.pageSize)
        : query.pageSize;
    for await (const page of iterateStudyPages({
      ...query,
      pageSize,
      pageToken,
      countTotal: true,
    })) {
      if (!totalLogged && page.totalCount !== undefined) {
        console.log(`Matching studies on ClinicalTrials.gov: ${page.totalCount}`);
        totalLogged = true;
      }

      const remaining = limit === undefined ? Infinity : limit - fetched;
      const rawStudies = page.studies.slice(0, remaining);
      fetched += rawStudies.length;

      const batch = parseBatch(rawStudies);
      skipped += batch.skipped;
      upserted += await upsertStudies(batch.rows);
      for (const row of batch.rows) {
        cutoffDate = maxDate(cutoffDate, row.lastUpdatePosted);
      }

      const done = !page.nextPageToken || (limit !== undefined && fetched >= limit);
      await recordProgress(runId, {
        // Once done, no token is needed; otherwise save where to resume from.
        pageToken: done ? null : (page.nextPageToken ?? null),
        studiesFetched: fetched,
        studiesUpserted: upserted,
        cutoffDate,
      });
      console.log(`  fetched ${fetched}, upserted ${upserted}`);
      if (done) break;
    }

    await finishRun(runId, { status: "succeeded", cutoffDate });
    return { runId, fetched, upserted, skipped, cutoffDate };
  } catch (err) {
    await finishRun(runId, {
      status: "failed",
      error: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}
