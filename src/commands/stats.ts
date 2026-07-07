import { sql } from "../db/client.ts";

export async function statsCommand(): Promise<void> {
  const [counts] = await sql<
    [{ total: string; min_updated: string | null; max_updated: string | null }]
  >`
    SELECT count(*) AS total,
           min(last_update_posted)::text AS min_updated,
           max(last_update_posted)::text AS max_updated
    FROM studies
  `;
  console.log(`Studies: ${counts.total}`);
  console.log(
    `last_update_posted range: ${counts.min_updated ?? "-"} .. ${counts.max_updated ?? "-"}`,
  );

  const byStatus = await sql<{ overall_status: string | null; n: string }[]>`
    SELECT overall_status, count(*) AS n
    FROM studies GROUP BY overall_status ORDER BY n DESC
  `;
  console.log("\nBy overall_status:");
  for (const row of byStatus) {
    console.log(`  ${(row.overall_status ?? "(none)").padEnd(28)} ${row.n}`);
  }

  const byPhase = await sql<{ phase: string | null; n: string }[]>`
    SELECT p AS phase, count(*) AS n
    FROM studies LEFT JOIN LATERAL unnest(coalesce(phase, ARRAY['(none)'])) AS p ON true
    GROUP BY p ORDER BY n DESC
  `;
  console.log("\nBy phase:");
  for (const row of byPhase) {
    console.log(`  ${(row.phase ?? "(none)").padEnd(28)} ${row.n}`);
  }

  const byType = await sql<{ study_type: string | null; n: string }[]>`
    SELECT study_type, count(*) AS n
    FROM studies GROUP BY study_type ORDER BY n DESC
  `;
  console.log("\nBy study_type:");
  for (const row of byType) {
    console.log(`  ${(row.study_type ?? "(none)").padEnd(28)} ${row.n}`);
  }

  const runs = await sql<
    {
      id: number;
      kind: string;
      status: string;
      started_at: string;
      studies_fetched: number | null;
      studies_upserted: number | null;
      cutoff_date: string | null;
    }[]
  >`
    SELECT id, kind, status,
           to_char(started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS') AS started_at,
           studies_fetched, studies_upserted,
           cutoff_date::text AS cutoff_date
    FROM ingestion_runs ORDER BY id DESC LIMIT 10
  `;
  console.log("\nRecent ingestion runs:");
  for (const r of runs) {
    console.log(
      `  #${r.id} ${r.kind.padEnd(12)} ${r.status.padEnd(10)} ` +
        `fetched=${r.studies_fetched ?? 0} upserted=${r.studies_upserted ?? 0} ` +
        `cutoff=${r.cutoff_date ?? "-"} (${r.started_at} UTC)`,
    );
  }
}
