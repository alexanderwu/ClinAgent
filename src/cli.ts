import { parseArgs } from "node:util";
import { bulkCommand } from "./commands/bulk.ts";
import { sampleCommand } from "./commands/sample.ts";
import { statsCommand } from "./commands/stats.ts";
import { syncCommand } from "./commands/sync.ts";
import { closeDb } from "./db/client.ts";

const USAGE = `Usage: pnpm ingest <command> [options]

Commands:
  sample   Ingest a sample of studies via API v2
             --limit <n>     max studies (default: SAMPLE_LIMIT, 5000)
             --cond <text>   condition/disease filter (query.cond)
             --resume        continue the last interrupted sample run
  sync     Incremental sync of studies updated since the last successful run
             --since <date>  override cutoff (YYYY-MM-DD)
             --resume        continue the last interrupted sync run
  bulk     Bulk load a zip of v2-format study records
             --file <path>   local zip file
             --url <url>     download URL
  stats    Row counts, status/phase/type distributions, recent runs
`;

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  const { values } = parseArgs({
    args: rest,
    options: {
      limit: { type: "string" },
      cond: { type: "string" },
      resume: { type: "boolean" },
      since: { type: "string" },
      file: { type: "string" },
      url: { type: "string" },
    },
  });

  const limit =
    values.limit === undefined ? undefined : Number.parseInt(values.limit, 10);
  if (limit !== undefined && (!Number.isFinite(limit) || limit <= 0)) {
    throw new Error(`--limit must be a positive integer, got "${values.limit}"`);
  }
  if (values.since !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(values.since)) {
    throw new Error(`--since must be YYYY-MM-DD, got "${values.since}"`);
  }

  switch (command) {
    case "sample":
      await sampleCommand({ limit, cond: values.cond, resume: values.resume });
      break;
    case "sync":
      await syncCommand({ since: values.since, resume: values.resume });
      break;
    case "bulk":
      await bulkCommand({ file: values.file, url: values.url });
      break;
    case "stats":
      await statsCommand();
      break;
    default:
      console.log(USAGE);
      process.exitCode = command ? 1 : 0;
      return;
  }
}

try {
  await main();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await closeDb();
}
