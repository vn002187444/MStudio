/**
 * W4-08: same-origin media proxy helpers (web read side).
 *
 * New AutoSEO content is rewritten at publish time by the BKNS API. These
 * helpers provide defense-in-depth for articles already stored with internal
 * `autoseo.minds.io.vn` media URLs: any such URL is routed through the
 * same-origin `/api/media` proxy before it reaches rendered HTML or og:image.
 */

const DEFAULT_INTERNAL_HOSTS = ["autoseo.minds.io.vn"];

type InternalHostsCache = {
  envKey: string;
  hosts: string[];
  hostSubstrings: string[];
  urlRegex: RegExp | null;
};

let internalHostsCache: InternalHostsCache | null = null;

function getInternalHostsCache(): InternalHostsCache {
  const raw = process.env.NEXT_PUBLIC_INTERNAL_MEDIA_HOSTS || process.env.INTERNAL_MEDIA_HOSTS || "";
  if (internalHostsCache && internalHostsCache.envKey === raw) return internalHostsCache;

  const extra = raw
    .split(",")
    .map((h) => h.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/+$/, ""))
    .filter(Boolean);
  const hosts = Array.from(new Set([...DEFAULT_INTERNAL_HOSTS, ...extra]));
  const hostSubstrings = hosts.map((h) => h.toLowerCase());
  const hostPattern = hosts.map((h) => h.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const urlRegex = hostPattern ? new RegExp(`https?://(?:${hostPattern})[^\\s"'<>()\\\\\\]]*`, "gi") : null;

  internalHostsCache = { envKey: raw, hosts, hostSubstrings, urlRegex };
  return internalHostsCache;
}

function internalHosts(): string[] {
  return getInternalHostsCache().hosts;
}

function siteOrigin(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL || process.env.SITE_URL || "https://mstudio.minds.io.vn").replace(/\/$/, "");
}

export function isInternalMediaUrl(rawUrl?: string | null): boolean {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    return false;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  const host = u.hostname.toLowerCase();
  return internalHosts().some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
}

/** Rewrite a single internal media URL to the same-origin proxy. Non-matching URLs are returned unchanged. */
export function toSameOriginMediaUrl(rawUrl?: string | null): string | undefined | null {
  if (!rawUrl) return rawUrl;
  const trimmed = rawUrl.trim();
  if (!isInternalMediaUrl(trimmed)) return rawUrl;
  return `${siteOrigin()}/api/media?u=${encodeURIComponent(trimmed)}`;
}

/**
 * Rewrite every internal media URL embedded in a free-form string (HTML
 * src/srcset, Markdown image syntax, JSON-LD or bare URLs). Idempotent.
 */
export function rewriteInternalMediaUrls<T>(value: T): T {
  if (typeof value !== "string" || value === "") return value;
  const { hosts, hostSubstrings, urlRegex } = getInternalHostsCache();
  if (hosts.length === 0 || !urlRegex) return value;

  const lower = value.toLowerCase();
  if (!hostSubstrings.some((host) => lower.includes(host))) return value;

  // Global regex is module-cached; reset lastIndex before each use.
  urlRegex.lastIndex = 0;
  return value.replace(urlRegex, (match) => {
    const clean = match.replace(/&(?:amp|#38);?$/i, "&").replace(/[.,;:!?]+$/, "");
    const trailing = match.slice(clean.length);
    return `${siteOrigin()}/api/media?u=${encodeURIComponent(clean)}${trailing}`;
  }) as T;
}
