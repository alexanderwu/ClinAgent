import { ingestFromApi } from "../ingest.ts";
import { lastSuccessfulCutoff } from "../runs.ts";

export async function syncCommand(args: {
  since?: string | undefined;
  resume?: boolean | undefined;
}): Promise<void> {
  const cutoff = args.since ?? (await lastSuccessfulCutoff());
  if (!cutoff) {
    throw new Error(
      "No previous successful run with a cutoff date. Run `pnpm ingest sample` " +
        "(or `bulk`) first, or pass --since YYYY-MM-DD.",
    );
  }
  // Inclusive lower bound: same-day updates after the previous run are
  // re-fetched; upserts make the overlap harmless.
  console.log(`Incremental sync: studies updated since ${cutoff}`);
  const result = await ingestFromApi({
    kind: "incremental",
    query: {
      advancedFilter: `AREA[LastUpdatePostDate]RANGE[${cutoff},MAX]`,
    },
    resume: args.resume,
  });
  console.log(
    `Run #${result.runId} succeeded: ${result.fetched} fetched, ` +
      `${result.upserted} upserted, ${result.skipped} skipped, ` +
      `new cutoff ${result.cutoffDate ?? cutoff}`,
  );
}
