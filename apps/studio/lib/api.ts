/**
 * API base URL duy nhất cho apps/studio (mọi fetch server-side).
 * Primary: https://api-mstudio.minds.io.vn (BKNS Backend SQLite SSD — nguồn ghi duy nhất)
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

/**
 * Resilient fetch helper: tries custom domain Edge API first (with independent timeout),
 * and automatically falls back to BKNS SQLite host on 404/5xx/522/network errors.
 */
export async function fetchApi(path: string, init?: RequestInit): Promise<Response> {
  const normPath = path.startsWith("/") ? path : `/${path}`;
  const primaryUrl = `${apiBaseUrl()}${normPath}`;
  const fallbackUrl = `${apiFallbackUrl()}${normPath}`;
  const { signal: callerSignal, ...restInit } = init || {};

  try {
    const res = await fetch(primaryUrl, {
      ...restInit,
      signal: callerSignal ?? AbortSignal.timeout(5000),
    });
    if (!res.ok && (res.status === 404 || res.status === 522 || res.status === 1042 || res.status >= 500)) {
      return await fetch(fallbackUrl, {
        ...restInit,
        signal: AbortSignal.timeout(5000),
      });
    }
    return res;
  } catch {
    return await fetch(fallbackUrl, {
      ...restInit,
      signal: AbortSignal.timeout(5000),
    });
  }
}

