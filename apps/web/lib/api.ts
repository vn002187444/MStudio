/**
 * API base URL duy nhất cho apps/web (mọi fetch server-side).
 * Primary: https://api-mstudio.minds.io.vn (BKNS Backend SQLite SSD — dữ liệu real-time & toàn bộ lịch sử)
 * Fallback: https://api.mstudio.minds.io.vn (Cloudflare Edge Worker + D1 Hot Standby)
 */
export function apiBaseUrl(): string {
  if (
    process.env.MSTUDIO_API_URL &&
    !process.env.MSTUDIO_API_URL.includes("mstudio-api.vn002187444.workers.dev")
  ) {
    return process.env.MSTUDIO_API_URL;
  }
  return "https://api-mstudio.minds.io.vn";
}

export function apiFallbackUrl(): string {
  return "https://api.mstudio.minds.io.vn";
}

export type FetchApiInit = RequestInit & {
  timeoutMs?: number;
};

/**
 * Hard per-attempt ceiling for every upstream (BKNS/Worker) fetch.
 *
 * Cloudflare Workers kill the isolate with error 1102 (CPU/subrequest budget)
 * when an upstream hangs on a cold start. Each leg (primary + fallback) must
 * abort well inside that budget; callers may ask for a shorter timeout, but
 * never a longer one. 4500ms leaves headroom for the fallback leg and the
 * graceful static-payload return.
 */
export const MAX_UPSTREAM_TIMEOUT_MS = 4500;
const DEFAULT_UPSTREAM_TIMEOUT_MS = 3500;

function resolveTimeoutMs(requested?: number): number {
  if (typeof requested === "number" && Number.isFinite(requested) && requested > 0) {
    return Math.min(requested, MAX_UPSTREAM_TIMEOUT_MS);
  }
  return DEFAULT_UPSTREAM_TIMEOUT_MS;
}

/**
 * Resilient fetch helper:
 * - Uses independent timeout signal for each attempt so an aborted primary never breaks the fallback.
 * - Always returns a valid JSON response so server components never crash into 500 errors.
 */
export async function fetchApi(path: string, init?: FetchApiInit): Promise<Response> {
  const normPath = path.startsWith("/") ? path : `/${path}`;
  const primaryUrl = `${apiBaseUrl()}${normPath}`;
  const fallbackUrl = `${apiFallbackUrl()}${normPath}`;

  const baseHeaders: Record<string, string> = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36 MStudio-Edge/1.0",
    "Accept": "application/json",
  };

  const {
    cache: _ignoredCache,
    headers: initHeaders,
    signal: initSignal,
    timeoutMs,
    ...cleanInit
  } = init || {};
  const effectiveTimeoutMs = resolveTimeoutMs(timeoutMs);
  const mergedHeaders = {
    ...baseHeaders,
    ...(initHeaders ? Object.fromEntries(new Headers(initHeaders).entries()) : {}),
  };

  // Hard ceiling signal for one attempt. If the caller supplied a signal,
  // honor it but never let it extend past the 4500ms Worker-budget cap.
  const attemptSignal = (callerSignal?: AbortSignal | null): AbortSignal => {
    const timeoutSignal = AbortSignal.timeout(effectiveTimeoutMs);
    if (callerSignal) {
      return typeof AbortSignal.any === "function"
        ? AbortSignal.any([callerSignal, timeoutSignal])
        : timeoutSignal;
    }
    return timeoutSignal;
  };

  // 1. Try Primary with fresh timeout signal
  try {
    const primaryInit: RequestInit = {
      ...cleanInit,
      headers: mergedHeaders,
      signal: attemptSignal(initSignal),
    };
    const res = await fetch(primaryUrl, primaryInit);
    if (res.ok) {
      return res;
    }
  } catch {}

  // 2. Try Fallback with clean separate timeout signal (never shares the
  //    primary abort state, so a primary timeout cannot cancel the fallback).
  try {
    const fallbackInit: RequestInit = {
      ...cleanInit,
      headers: mergedHeaders,
      signal: attemptSignal(null),
    };
    const fbRes = await fetch(fallbackUrl, fallbackInit);
    if (fbRes.ok) {
      return fbRes;
    }
  } catch {}

  // 3. Graceful fallback payload: guarantees no 500 crash on server components
  return new Response(JSON.stringify({ rows: [], categories: [] }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}
