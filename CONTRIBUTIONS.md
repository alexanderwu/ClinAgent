# Contributing to ClinAgent

This doc orients a new developer to the codebase: what the project is, how the
pieces fit together, and where to make common changes. For setup and CLI
usage, see [README.md](README.md) first — this doc assumes you've already run
`pnpm install` and `pnpm db:migrate`.

## What this project is

ClinAgent will eventually be a RAG (retrieval-augmented generation) application
over [ClinicalTrials.gov](https://clinicaltrials.gov) study records — i.e. a
system that lets an LLM answer questions about clinical trials by retrieving
relevant study text rather than relying on training data alone.

**Right now, only Phase 1 exists: the ingestion pipeline.** There is no
chunking, embedding, or retrieval yet. What's here is a CLI that downloads
study records from ClinicalTrials.gov (via its API or a bulk data dump) and
loads them into Postgres, keeping them up to date over time. See
[PLAN.md](PLAN.md) for the full phased roadmap and the original design
decisions.

If you're picking this up cold: think of it as "the data pipeline for a RAG
app," not the RAG app itself.

## Mental model: one parser, two feeders, one sink

```
API v2 (sample + incremental) ──▶ fetch → validate → parse ──▶ Postgres
bulk zip (full corpus)        ──▶   (one shared path)          studies + ingestion_runs
```

There are two ways studies get into the system — paging through the API, or
streaming a bulk zip export — but both funnel through the *same* parse/upsert
code. If you're fixing a data-quality bug, it almost always belongs in
[src/parse.ts](src/parse.ts), not in one of the two feeders.

Everything is idempotent: rows are upserted by `nct_id` (primary key), so
re-running any command, or overlapping date ranges in `sync`, is always safe.

## Code tour

Read these roughly in this order to understand the pipeline:

| File | Role |
|---|---|
| [src/cli.ts](src/cli.ts) | Entry point (`pnpm ingest <command>`). Parses argv, dispatches to a command, always closes the DB pool in a `finally`. |
| [src/commands/sample.ts](src/commands/sample.ts), [sync.ts](src/commands/sync.ts) | Thin wrappers that call `ingestFromApi` with different queries (a fixed sample vs. an incremental date filter). |
| [src/commands/bulk.ts](src/commands/bulk.ts) | Streams a zip file/URL entry-by-entry (never buffers the whole archive) and reuses `parseBatch`/`upsertStudies`. |
| [src/commands/stats.ts](src/commands/stats.ts) | Read-only reporting queries; no business logic. |
| [src/ingest.ts](src/ingest.ts) | The shared API-driven ingest loop (`ingestFromApi`) used by `sample` and `sync`: pages through the API, upserts each page, records resumable progress. |
| [src/api/client.ts](src/api/client.ts) | HTTP layer: retry with backoff on 429/5xx, request timeout, page iteration (`iterateStudyPages`). |
| [src/api/types.ts](src/api/types.ts) | Zod schemas for the *shape* of a study record — deliberately tolerant (`.loose()`), only describing fields we actually read. |
| [src/parse.ts](src/parse.ts) | Raw JSON → typed `StudyRow`. Date normalization, validation, the one place that decides a record is unusable. |
| [src/upsert.ts](src/upsert.ts) | Batched `INSERT ... ON CONFLICT (nct_id) DO UPDATE`. |
| [src/runs.ts](src/runs.ts) | CRUD over `ingestion_runs`: start/finish/resume bookkeeping. |
| [src/db/schema.ts](src/db/schema.ts) | Drizzle table definitions — the source of truth for the DB shape. |
| [src/db/client.ts](src/db/client.ts), [migrate.ts](src/db/migrate.ts) | Postgres connection pool and migration runner. |
| [src/config.ts](src/config.ts) | All environment-variable configuration, with validated defaults. |

## Conventions

- **Raw JSON is the source of truth.** The `studies.raw` jsonb column holds
  the full record exactly as fetched. Extracted columns (`brief_title`,
  `overall_status`, etc.) are for filtering/inspection only. If you need a new
  extracted field, you don't need to re-fetch anything — just backfill from
  `raw` (see "Changing the schema" below).
- **Tolerant parsing.** [src/api/types.ts](src/api/types.ts) uses Zod's
  `.loose()` on every object so unknown fields pass through untouched. Only
  add a field to the schema if [src/parse.ts](src/parse.ts) actually reads it.
  A record is only rejected outright if it's missing an NCT ID or a
  `lastUpdatePostDate` (see `StudyParseError` in parse.ts) — everything else
  degrades to `null` rather than failing the run.
- **Resumability.** Long-running commands persist a `pageToken` (API) or
  running counts (bulk) on their `ingestion_runs` row after every batch, so a
  crash can be resumed with `--resume` instead of restarting from zero. If you
  add a new long-running command, follow the same pattern: `startRun` →
  `recordProgress` per batch → `finishRun` in a try/catch.
- **TypeScript imports use explicit `.ts` extensions** (e.g.
  `from "./config.ts"`) — this is a Node ESM + `verbatimModuleSyntax`
  requirement, not a typo. `tsconfig.json` also has
  `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes` on, so array
  indexing and optional fields are stricter than default TS.
- **No ORM magic for reporting.** [src/commands/stats.ts](src/commands/stats.ts)
  uses tagged-template raw SQL via `postgres` directly instead of Drizzle's
  query builder — that's intentional for ad hoc aggregate queries; CRUD paths
  (runs.ts, upsert.ts) use Drizzle.

## Making common changes

**Add/change an extracted column:**
1. Edit [src/db/schema.ts](src/db/schema.ts).
2. `pnpm db:generate` (Drizzle diffs the schema and writes a migration under `drizzle/`).
3. `pnpm db:migrate` to apply it locally.
4. Update [src/parse.ts](src/parse.ts) to populate the new field from `raw`,
   and [src/api/types.ts](src/api/types.ts) if it needs a new Zod field to
   read from.
5. Update [src/upsert.ts](src/upsert.ts)'s `onConflictDoUpdate` set-list — it's
   not automatic, new columns must be added there explicitly.
6. Add/extend a fixture + test in `test/` (see below).

**Add a new CLI command:** add a `src/commands/<name>.ts`, wire it into the
`switch` and `USAGE` string in [src/cli.ts](src/cli.ts). If it fetches from
the API, prefer reusing `ingestFromApi`/`parseBatch` rather than writing a new
loop.

**Fix a parsing bug:** almost certainly in [src/parse.ts](src/parse.ts) or the
Zod schema in [src/api/types.ts](src/api/types.ts). Add a fixture under
`test/fixtures/` reproducing the edge case rather than only asserting on the
bug in isolation — the existing fixtures (withdrawn study, partial dates,
missing `lastUpdatePostDate`, minimal observational record) are the pattern to
follow.

## Testing

```bash
pnpm test        # vitest — parser unit tests against fixture JSON
pnpm typecheck    # tsc --noEmit, strict mode
```

Tests currently only cover [src/parse.ts](src/parse.ts) against hand-built
fixtures in [test/fixtures/](test/fixtures/) (the dev environment can't reach
clinicaltrials.gov, so these were built to match the documented v2 record
shape rather than downloaded — swap in live records if you get a chance).
There are no integration tests against a real Postgres instance yet; if you
add DB-touching logic, test it manually against the Docker Compose instance
and consider adding integration coverage.

## Known environment quirks

- **Egress to clinicaltrials.gov may be blocked** in sandboxed/CI
  environments. If `pnpm ingest sample` hangs or fails to connect, that's
  likely why — it's not necessarily a code bug.
- **Corporate proxies:** Node's built-in `fetch` ignores `HTTPS_PROXY` unless
  you run with `NODE_USE_ENV_PROXY=1` (Node ≥ 22.21).
- **Postgres runs on port 5433**, not the Postgres default 5432 (see
  [docker-compose.yml](docker-compose.yml)) — deliberate, to avoid clashing
  with a locally-installed Postgres.

## Roadmap context

Phases 2–4 (chunking/embedding, retrieval/generation, ops) aren't started.
If you're implementing one of those, read [PLAN.md](PLAN.md)'s "Later phases"
section — the schema already reserves a `study_chunks` table with a
`pgvector` column for Phase 2, and the `pgvector` extension is already enabled
in the migration even though nothing uses it yet.
