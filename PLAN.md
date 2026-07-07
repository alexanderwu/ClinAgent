# ClinAgent — ClinicalTrials.gov RAG App

## Goal

A RAG application over ClinicalTrials.gov study records. **This plan covers Phase 1: the ingestion pipeline** — downloading study data, storing it in Postgres, and keeping it fresh. Chunking, embedding, and retrieval come in later phases; the schema is designed so they slot in without rework.

## Decisions (locked in)

| Decision | Choice |
|---|---|
| Initial scope | Small sample (~a few thousand studies) to validate the pipeline end-to-end, then scale toward the full corpus (~540k studies) |
| Fetch strategy | Hybrid: ClinicalTrials.gov API v2 for sample + incremental updates; bulk download path for the eventual full-corpus load |
| Stack | TypeScript / Node.js |
| Storage | Postgres (Docker Compose, `pgvector/pgvector` image) |
| Embeddings | Not in this phase — schema is pgvector-ready, no embedding step yet |

## Data source notes

- **API v2**: `https://clinicaltrials.gov/api/v2/studies` — JSON, `pageSize` up to 1000, cursor via `pageToken`. Supports field selection (`fields`), filters (`query.cond`, `filter.overallStatus`, `filter.advanced` with date ranges), and `countTotal=true`.
- **Incremental updates**: filter on `LastUpdatePostDate` (e.g. `filter.advanced=AREA[LastUpdatePostDate]RANGE[2026-07-01,MAX]`) to fetch only studies changed since the last run.
- **Bulk download**: ClinicalTrials.gov publishes all study records as a zipped set of v2-format JSON files ("Download all study records"). Same record shape as the API, so one parser serves both paths.
- **Record shape**: each study is one JSON document keyed by `nctId`, with `protocolSection` (identification, status, description, conditions, eligibility, arms/interventions, outcomes), optional `resultsSection`, and `derivedSection`. The RAG-relevant text lives mostly in `briefSummary`, `detailedDescription`, and `eligibilityCriteria`.
- **Rate limits**: no published hard limit, but be polite — sequential requests with retry/backoff on 429/5xx.

## Architecture

```
                    ┌─────────────────────────────┐
  API v2 (sample +  │  ingest CLI (TypeScript)    │      Postgres (Docker)
  incremental) ─────▶  fetch → validate → parse ──▶  studies (raw jsonb + columns)
  bulk zip (full    │  batched upserts, resumable │      ingestion_runs (bookkeeping)
  corpus later) ────▶                             │
                    └─────────────────────────────┘
```

One parser/upsert path; two fetchers (API pages, bulk zip entries) that feed it.

## Schema (v1)

```sql
CREATE EXTENSION IF NOT EXISTS vector;  -- enabled now, used in Phase 2

CREATE TABLE studies (
  nct_id            text PRIMARY KEY,
  raw               jsonb NOT NULL,          -- full study record, reprocessable
  brief_title       text,
  official_title    text,
  overall_status    text,
  phase             text[],
  conditions        text[],
  study_type        text,
  enrollment        integer,
  start_date        date,
  completion_date   date,
  last_update_posted date NOT NULL,          -- drives incremental sync
  ingested_at       timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON studies (last_update_posted);
CREATE INDEX ON studies USING gin (conditions);

CREATE TABLE ingestion_runs (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind          text NOT NULL,               -- 'sample' | 'bulk' | 'incremental'
  started_at    timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz,
  status        text NOT NULL DEFAULT 'running',  -- running | succeeded | failed
  cutoff_date   date,                        -- high-water mark for incremental
  studies_fetched integer DEFAULT 0,
  studies_upserted integer DEFAULT 0,
  error         text
);

-- Phase 2 (not created yet, schema reserved):
-- study_chunks (id, nct_id FK, section, chunk_index, content, embedding vector(N))
```

Raw JSONB is the source of truth; extracted columns exist for filtering and inspection. Changing the parse logic never requires re-downloading.

## Work plan

### Step 1 — Scaffolding
- [ ] `pnpm init`, TypeScript (strict, ESM), `tsx` for dev execution
- [ ] `docker-compose.yml` with `pgvector/pgvector:pg17`, volume, healthcheck
- [ ] `.env` / config module (DATABASE_URL, page size, sample size)
- [ ] DB layer: `postgres` (postgres.js) + Drizzle ORM for schema/migrations
- [ ] Migration 0001: extension + `studies` + `ingestion_runs`

### Step 2 — API v2 client
- [ ] Typed client for `/api/v2/studies`: pagination via `pageToken`, retry with exponential backoff, timeout handling
- [ ] Zod schema for the study record fields we extract (tolerant — unknown fields pass through into `raw`)
- [ ] Parser: study JSON → `studies` row

### Step 3 — Sample ingest (validates the pipeline)
- [ ] `pnpm ingest sample --limit 5000 [--cond "..."]` — pages through API v2, batched upserts (`ON CONFLICT (nct_id) DO UPDATE`)
- [ ] Resumable: persist `pageToken` progress in `ingestion_runs` so a crash doesn't restart from zero
- [ ] Run it; sanity-check counts, spot-check records against the website

### Step 4 — Incremental sync
- [ ] `pnpm ingest sync` — reads the last successful run's `cutoff_date`, fetches studies with `LastUpdatePostDate >=` it, upserts
- [ ] Idempotent: re-running is safe (upserts by `nct_id`)

### Step 5 — Bulk load path (full corpus, when ready to scale)
- [ ] Download + stream-unzip the full study-record archive without loading it all in memory
- [ ] Feed entries through the same parser/upsert path; batch commits (~1k rows)
- [ ] Then `ingest sync` takes over for freshness

### Step 6 — Quality gates
- [ ] Unit tests for the parser against fixture JSON (a handful of real downloaded records, incl. edge cases: no results section, missing dates, withdrawn studies)
- [ ] `pnpm ingest stats` — row counts, status/phase distribution, min/max `last_update_posted`
- [ ] README: setup + run instructions

## Later phases (out of scope here)

- **Phase 2 — Chunk + embed**: split `briefSummary` / `detailedDescription` / `eligibilityCriteria` into sections, embed into `study_chunks.embedding` (pgvector), HNSW index
- **Phase 3 — Retrieval + generation**: hybrid search (vector + metadata filters like condition/status/phase), RAG API endpoint, citation of NCT IDs
- **Phase 4 — Ops**: scheduled `ingest sync`, monitoring