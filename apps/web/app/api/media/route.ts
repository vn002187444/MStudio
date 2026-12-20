import { NextResponse } from "next/server";
import { MAX_UPSTREAM_TIMEOUT_MS } from "../../../lib/api";

/**
 * W4-08 same-origin media proxy.
 *
 * AutoSEO publishes articles whose images live on the internal
 * `autoseo.minds.io.vn` origin. The BKNS publish handler rewrites those URLs to
 * `${siteOrigin}/api/media?u=<encoded>`, so public HTML, `og:image` and JSON-LD
 * never expose the internal host. This route fetches the allowed upstream
 * server-to-server and streams the bytes back with aggressive cache headers.
 *
 * Security:
 *  - Only http/https URLs whose host is on INTERNAL_MEDIA_HOSTS (default
 *    autoseo.minds.io.vn) are proxied; this is an allowlist, never an open proxy.
 *  - Only image/* responses are passed through.
 *  - Hard per-request timeout so a slow upstream can never trigger a Worker
 *    1102 cold-start/subrequest kill.
 */

const DEFAULT_ALLOWED_HOSTS = ["autoseo.minds.io.vn"];

function allowedHosts(): string[] {
  const raw = process.env.INTERNAL_MEDIA_HOSTS || process.env.AUTOSEO_MEDIA_HOSTS || "";
  const extra = raw
    .split(",")
    .map((h) => h.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/+$/, ""))
    .filter(Boolean);
  return Array.from(new Set([...DEFAULT_ALLOWED_HOSTS, ...extra]));
}

function isAllowedTarget(rawUrl: string): URL | null {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (u.username || u.password) return null;
  // Only the Hub media namespace is proxied (never arbitrary paths on the host).
  if (!u.pathname.startsWith("/api/v1/media/")) return null;
  const host = u.hostname.toLowerCase();
  const allowed = allowedHosts();
  if (!allowed.some((h) => host === h || host.endsWith(`.${h}`))) return null;
  return u;
}

// 1x1 transparent PNG used as a non-breaking fallback when upstream is slow/dead.
// Decoded with atob/Uint8Array (not Node Buffer) so the edge runtime needs no nodejs_compat.
const TRANSPARENT_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

function transparentPngBuffer(): ArrayBuffer {
  const binary = atob(TRANSPARENT_PNG_BASE64);
  const buffer = new ArrayBuffer(binary.length);
  const view = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) view[i] = binary.charCodeAt(i);
  return buffer;
}

export const runtime = "edge";
const MAX_MEDIA_BYTES = 8 * 1024 * 1024; // 8 MB hard cap for proxied images
export const revalidate = 86400;

export async function GET(req: Request): Promise<Response> {
  const requestUrl = new URL(req.url);
  const targetParam = requestUrl.searchParams.get("u") || requestUrl.searchParams.get("url");

  if (!targetParam) {
    return new NextResponse("Missing media target", {
      status: 400,
      headers: { "X-Content-Type-Options": "nosniff" },
    });
  }

  const target = isAllowedTarget(targetParam);
  if (!target) {
    // Never reveal whether the host exists; refuse open-proxy abuse.
    return new NextResponse("Media host not allowed", {
      status: 403,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
        "Cross-Origin-Resource-Policy": "same-origin",
      },
    });
  }

  const upstreamHeaders = new Headers({
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36 MStudio-Media-Proxy/1.0",
    Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
  });

  let upstream: Response;
  try {
    upstream = await fetch(target.toString(), {
      method: "GET",
      headers: upstreamHeaders,
      redirect: "manual", // never follow redirects off the allowlisted host (SSRF via open redirect)
      signal: AbortSignal.timeout(MAX_UPSTREAM_TIMEOUT_MS),
      // Next/Cloudflare edge cache: keep hot media at the edge and revalidate
      // in the background so a slow origin never blocks a reader request.
      next: { revalidate: 86400 },
    });
  } catch {
    // Upstream timeout/network error: return a tiny cacheable placeholder
    // instead of hanging or emitting a 5xx that breaks article rendering.
    return new NextResponse(transparentPngBuffer(), {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "public, max-age=60, stale-while-revalidate=300",
        "X-Content-Type-Options": "nosniff",
        "Cross-Origin-Resource-Policy": "same-origin",
      },
    });
  }

  if (!upstream.ok) {
    return new NextResponse(transparentPngBuffer(), {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "public, max-age=60, stale-while-revalidate=300",
        "X-Content-Type-Options": "nosniff",
        "Cross-Origin-Resource-Policy": "same-origin",
      },
    });
  }

  const contentType = upstream.headers.get("content-type") || "image/jpeg";
  if (!contentType.toLowerCase().startsWith("image/")) {
    return new NextResponse("Upstream did not return an image", {
      status: 415,
      headers: { "X-Content-Type-Options": "nosniff" },
    });
  }

  const declaredLength = Number(upstream.headers.get("content-length") || 0);
  if (declaredLength > MAX_MEDIA_BYTES) {
    return new NextResponse("Media too large", { status: 413, headers: { "X-Content-Type-Options": "nosniff" } });
  }

  const buffer = await upstream.arrayBuffer();
  if (buffer.byteLength > MAX_MEDIA_BYTES) {
    return new NextResponse("Media too large", { status: 413, headers: { "X-Content-Type-Options": "nosniff" } });
  }

  return new NextResponse(buffer, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      // Aggressive edge + browser caching; media is content-addressed by source URL.
      "Cache-Control": "public, max-age=86400, s-maxage=604800, stale-while-revalidate=604800",
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
      "Referrer-Policy": "strict-origin-when-cross-origin",
    },
  });
}
