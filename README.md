# ClinAgent

RAG application over [ClinicalTrials.gov](https://clinicaltrials.gov) study records.

**Current status: Phase 1 — ingestion pipeline.** Downloads study records (API v2 or bulk zip), stores them in Postgres, and keeps them fresh with incremental sync. Chunking, embedding, and retrieval come in later phases; the schema is pgvector-ready (see [PLAN.md](PLAN.md)).

## Prerequisites

- Node.js ≥ 20.12
- pnpm
- Docker (for Postgres)

## Setup

```bash
pnpm install
docker compose up -d --wait   # Postgres 17 + pgvector on localhost:5432
pnpm db:migrate               # create extension + tables
```

Configuration is via environment variables (or a `.env` file); see [.env.example](.env.example) for the knobs and their defaults. With Docker Compose defaults, no `.env` is needed.

## Usage

```bash
# Ingest a sample via API v2 (validates the pipeline end-to-end)
pnpm ingest sample --limit 5000
pnpm ingest sample --limit 2000 --cond "glioblastoma"

# A crashed/interrupted run saves its page token; pick up where it left off
pnpm ingest sample --resume

# Incremental sync: fetch studies updated since the last successful run
pnpm ingest sync
pnpm ingest sync --since 2026-07-01   # explicit cutoff override

# Bulk load the full corpus from the "Download all study records" zip
pnpm ingest bulk --file /path/to/AllStudies.zip
pnpm ingest bulk --url "https://..."

# Row counts, status/phase/type distributions, recent runs
pnpm ingest stats
```

The intended lifecycle: `sample` to validate, `bulk` for the full ~540k-study corpus, then scheduled `sync` runs for freshness. All paths are idempotent — records upsert by `nct_id`, so overlaps and re-runs are safe.

## How it works

```
API v2 (sample + incremental) ──▶ fetch → validate → parse ──▶ Postgres
bulk zip (full corpus)        ──▶   (one shared path)          studies + ingestion_runs
```

- **`studies`**: one row per study. `raw` (jsonb) holds the full record as the source of truth — reparsing never requires re-downloading. Extracted columns (`brief_title`, `overall_status`, `phase`, `conditions`, `enrollment`, dates, …) exist for filtering and inspection. `last_update_posted` drives incremental sync.
- **`ingestion_runs`**: bookkeeping per run — status, counts, the incremental-sync high-water mark (`cutoff_date`), and the last API `page_token` so interrupted runs are resumable.
- **Parsing** ([src/parse.ts](src/parse.ts)): tolerant Zod validation — only the extracted fields are checked, everything else passes through into `raw`. Partial dates (`2024`, `2024-05`) are normalized to the first day. Records without an NCT ID or `lastUpdatePostDate` are skipped with a warning, never crash a run.
- **API client** ([src/api/client.ts](src/api/client.ts)): `pageToken` pagination, retry with exponential backoff + jitter on 429/5xx and network errors, 60s request timeout.
- **Bulk loader** ([src/commands/bulk.ts](src/commands/bulk.ts)): streams the zip (no full-archive buffering); handles entries that are a single study JSON, an array, a `{"studies": [...]}` wrapper, or JSONL.

Schema changes go through Drizzle: edit [src/db/schema.ts](src/db/schema.ts), then `pnpm db:generate` and `pnpm db:migrate`.

## Development

```bash
pnpm test        # parser unit tests against fixture records (vitest)
pnpm typecheck   # strict TypeScript, no emit
```

Fixtures in [test/fixtures/](test/fixtures/) are v2-format study records covering edge cases: results section present, withdrawn study without dates, month/year-precision dates, minimal observational record, and a record missing `lastUpdatePostDate`.

> Note for proxied environments: Node's built-in `fetch` ignores `HTTPS_PROXY` by default; run ingest commands with `NODE_USE_ENV_PROXY=1` (Node ≥ 22.21) if you're behind a proxy.

## Roadmap

- **Phase 2 — chunk + embed**: split summary/description/eligibility into `study_chunks`, pgvector embeddings, HNSW index
- **Phase 3 — retrieval + generation**: hybrid search (vector + metadata filters), RAG endpoint with NCT ID citations
- **Phase 4 — ops**: scheduled sync, monitoring
