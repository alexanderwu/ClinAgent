import { existsSync } from "node:fs";
import { resolve } from "node:path";

const envFile = resolve(process.cwd(), ".env");
if (existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

function intFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer, got "${raw}"`);
  }
  return value;
}

export const config = {
  databaseUrl:
    process.env.DATABASE_URL ??
    "postgres://postgres:postgres@localhost:5432/clinagent",
  apiBase: process.env.CTGOV_API_BASE ?? "https://clinicaltrials.gov/api/v2",
  pageSize: Math.min(intFromEnv("CTGOV_PAGE_SIZE", 1000), 1000),
  sampleLimit: intFromEnv("SAMPLE_LIMIT", 5000),
  upsertBatchSize: intFromEnv("UPSERT_BATCH_SIZE", 500),
} as const;
