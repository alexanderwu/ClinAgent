import { config } from "../config.ts";
import { ingestFromApi } from "../ingest.ts";

export async function sampleCommand(args: {
  limit?: number | undefined;
  cond?: string | undefined;
  resume?: boolean | undefined;
}): Promise<void> {
  const limit = args.limit ?? config.sampleLimit;
  console.log(
    `Sample ingest: up to ${limit} studies${args.cond ? ` (condition: "${args.cond}")` : ""}`,
  );
  const result = await ingestFromApi({
    kind: "sample",
    query: { cond: args.cond },
    limit,
    resume: args.resume,
  });
  console.log(
    `Run #${result.runId} succeeded: ${result.fetched} fetched, ` +
      `${result.upserted} upserted, ${result.skipped} skipped, ` +
      `cutoff ${result.cutoffDate ?? "n/a"}`,
  );
}
