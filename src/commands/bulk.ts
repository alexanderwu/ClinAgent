import { createReadStream } from "node:fs";
import type { Readable } from "node:stream";
import { Readable as NodeReadable } from "node:stream";
import unzipper from "unzipper";
import { fetchWithRetry } from "../api/client.ts";
import { config } from "../config.ts";
import type { StudyRow } from "../db/schema.ts";
import { parseBatch } from "../ingest.ts";
import { finishRun, recordProgress, startRun } from "../runs.ts";
import { upsertStudies } from "../upsert.ts";

/**
 * Bulk load: stream a zip of v2-format study records (ClinicalTrials.gov
 * "Download all study records") through the same parser/upsert path as the
 * API, without holding the archive in memory. Supports zip entries that are
 * a single study JSON, an array of studies, a `{ "studies": [...] }` wrapper,
 * or line-delimited JSON (.jsonl / .ndjson).
 */
export async function bulkCommand(args: {
  file?: string | undefined;
  url?: string | undefined;
}): Promise<void> {
  if (!args.file && !args.url) {
    throw new Error(
      "Bulk load needs a source: --file <path-to-zip> or --url <https://...zip>",
    );
  }

  let source: Readable;
  if (args.file) {
    console.log(`Bulk load from file ${args.file}`);
    source = createReadStream(args.file);
  } else {
    console.log(`Bulk load from ${args.url}`);
    const res = await fetchWithRetry(args.url!);
    if (!res.body) throw new Error("Response has no body");
    source = NodeReadable.fromWeb(res.body as import("node:stream/web").ReadableStream);
  }

  const run = await startRun("bulk", { file: args.file, url: args.url });
  let fetched = 0;
  let upserted = 0;
  let skipped = 0;
  let cutoffDate: string | null = null;
  let pending: StudyRow[] = [];

  const flush = async (): Promise<void> => {
    if (pending.length === 0) return;
    upserted += await upsertStudies(pending);
    for (const row of pending) {
      if (!cutoffDate || row.lastUpdatePosted > cutoffDate) {
        cutoffDate = row.lastUpdatePosted;
      }
    }
    pending = [];
    await recordProgress(run.id, {
      studiesFetched: fetched,
      studiesUpserted: upserted,
      cutoffDate,
    });
    console.log(`  fetched ${fetched}, upserted ${upserted}`);
  };

  const ingestRecords = async (records: unknown[]): Promise<void> => {
    fetched += records.length;
    const batch = parseBatch(records);
    skipped += batch.skipped;
    pending.push(...batch.rows);
    if (pending.length >= config.upsertBatchSize) await flush();
  };

  try {
    const zip = source.pipe(unzipper.Parse({ forceStream: true }));
    for await (const entry of zip as AsyncIterable<unzipper.Entry>) {
      const name = entry.path;
      if (entry.type !== "File" || !/\.(json|jsonl|ndjson)$/i.test(name)) {
        entry.autodrain();
        continue;
      }
      const content = (await entry.buffer()).toString("utf8");
      if (/\.(jsonl|ndjson)$/i.test(name)) {
        const records = content
          .split("\n")
          .filter((line) => line.trim().length > 0)
          .map((line) => JSON.parse(line) as unknown);
        await ingestRecords(records);
      } else {
        const parsed = JSON.parse(content) as unknown;
        const records = Array.isArray(parsed)
          ? parsed
          : Array.isArray((parsed as { studies?: unknown[] })?.studies)
            ? (parsed as { studies: unknown[] }).studies
            : [parsed];
        await ingestRecords(records);
      }
    }
    await flush();
    await recordProgress(run.id, {
      studiesFetched: fetched,
      studiesUpserted: upserted,
      cutoffDate,
    });
    await finishRun(run.id, { status: "succeeded", cutoffDate });
    console.log(
      `Run #${run.id} succeeded: ${fetched} records, ${upserted} upserted, ` +
        `${skipped} skipped, cutoff ${cutoffDate ?? "n/a"}`,
    );
  } catch (err) {
    await finishRun(run.id, {
      status: "failed",
      error: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}
