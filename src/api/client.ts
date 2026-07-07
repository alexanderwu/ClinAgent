import { config } from "../config.ts";
import { studiesPageSchema, type StudiesPage } from "./types.ts";

const MAX_RETRIES = 5;
const REQUEST_TIMEOUT_MS = 60_000;

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

function isRetryable(status: number): boolean {
  return status === 429 || status >= 500;
}

async function sleep(ms: number): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}

/** GET with retry + exponential backoff on 429/5xx and network errors. */
export async function fetchWithRetry(url: URL | string): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    if (attempt > 0) {
      const backoff = Math.min(1000 * 2 ** (attempt - 1), 30_000);
      await sleep(backoff + Math.random() * 250);
    }
    try {
      const res = await fetch(url, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (res.ok) return res;
      lastError = new ApiError(
        `GET ${url} failed: ${res.status} ${res.statusText}`,
        res.status,
      );
      if (!isRetryable(res.status)) throw lastError;
    } catch (err) {
      if (err instanceof ApiError && !isRetryable(err.status ?? 0)) throw err;
      lastError = err;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new ApiError(`GET ${url} failed after ${MAX_RETRIES + 1} attempts`);
}

export interface StudiesQuery {
  /** Condition/disease query (query.cond). */
  cond?: string | undefined;
  /** Advanced filter, e.g. AREA[LastUpdatePostDate]RANGE[2026-07-01,MAX]. */
  advancedFilter?: string | undefined;
  pageSize?: number | undefined;
  pageToken?: string | undefined;
  countTotal?: boolean | undefined;
}

export async function fetchStudiesPage(
  query: StudiesQuery,
): Promise<StudiesPage> {
  const url = new URL(`${config.apiBase}/studies`);
  url.searchParams.set("format", "json");
  url.searchParams.set(
    "pageSize",
    String(query.pageSize ?? config.pageSize),
  );
  if (query.cond) url.searchParams.set("query.cond", query.cond);
  if (query.advancedFilter)
    url.searchParams.set("filter.advanced", query.advancedFilter);
  if (query.pageToken) url.searchParams.set("pageToken", query.pageToken);
  if (query.countTotal) url.searchParams.set("countTotal", "true");

  const res = await fetchWithRetry(url);
  return studiesPageSchema.parse(await res.json());
}

/**
 * Iterate pages of /studies, yielding each page. Callers persist
 * `nextPageToken` between pages to make ingestion resumable.
 */
export async function* iterateStudyPages(
  query: StudiesQuery,
): AsyncGenerator<StudiesPage> {
  let pageToken = query.pageToken;
  let first = true;
  while (true) {
    const page = await fetchStudiesPage({
      ...query,
      pageToken,
      countTotal: first && !pageToken && query.countTotal,
    });
    first = false;
    yield page;
    if (!page.nextPageToken) return;
    pageToken = page.nextPageToken;
  }
}
