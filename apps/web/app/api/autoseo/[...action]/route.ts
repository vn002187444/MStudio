import { cleanText } from "@mstudio/ui";
import { apiBaseUrl, apiFallbackUrl, fetchApi } from "../../../../lib/api";
import { siteOrigin } from "../../../../lib/seo";

const FORWARD_HEADER_NAMES = [
  "authorization",
  "x-api-key",
  "x-autoseo-key",
  "x-autoseo-timestamp",
  "x-autoseo-nonce",
  "x-autoseo-signature",
  "x-autoseo-signature-256",
  "content-type",
  "accept",
] as const;

const PROXY_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36 MStudio-AutoSEO-Proxy/1.0";

function buildForwardHeaders(req: Request): Record<string, string> {
  const out: Record<string, string> = {
    "User-Agent": PROXY_USER_AGENT,
    Accept: "application/json",
  };
  for (const name of FORWARD_HEADER_NAMES) {
    const val = req.headers.get(name);
    if (val) out[name] = val;
  }
  return out;
}

async function fetchUpstream(
  pathWithQuery: string,
  init: RequestInit,
  timeoutMs = 5000,
): Promise<Response | null> {
  const targets = [apiBaseUrl(), apiFallbackUrl()];
  for (const base of targets) {
    try {
      const res = await fetch(`${base}${pathWithQuery}`, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status < 500) {
        return res;
      }
    } catch {
      // Try next upstream
    }
  }
  return null;
}

async function relayJsonResponse(res: Response, origin: string): Promise<Response> {
  const text = await res.text();
  try {
    const json = JSON.parse(text) as Record<string, unknown>;
    if (typeof json.slug === "string" && json.slug) {
      const canonical = `${origin}/bai-viet/${json.slug}`;
      if (typeof json.publishedUrl === "string") {
        json.publishedUrl = canonical;
      }
      if (typeof json.url === "string") {
        json.url = canonical;
      }
    }
    return Response.json(json, { status: res.status });
  } catch {
    return new Response(text, {
      status: res.status,
      headers: {
        "Content-Type": res.headers.get("content-type") || "application/json; charset=utf-8",
      },
    });
  }
}

async function handleHealth(): Promise<Response> {
  let upstreamHealth: Record<string, unknown> | null = null;
  let canPublish = true;

  const res = await fetchUpstream("/api/autoseo/health", { method: "GET" }, 2500);
  if (res && res.ok) {
    try {
      const parsed = (await res.json()) as Record<string, unknown>;
      upstreamHealth = parsed;
      if (typeof parsed.canPublish === "boolean") {
        canPublish = parsed.canPublish;
      }
    } catch {
      // Ignore malformed upstream health JSON
    }
  }

  return Response.json({
    status: "ok",
    service: "MStudio Channel",
    canPublish,
    protocolVersion: "1.0",
    timestamp: new Date().toISOString(),
    ...(upstreamHealth ? { upstream: upstreamHealth } : {}),
  });
}

async function handleCategories(req: Request): Promise<Response> {
  const headers = buildForwardHeaders(req);
  const res = await fetchUpstream("/api/autoseo/categories", { method: "GET", headers }, 3500);
  if (res && (res.ok || res.status === 401 || res.status === 403)) {
    return relayJsonResponse(res, siteOrigin());
  }

  const catRes = await fetchApi("/categories", { cache: "no-store" });
  const catData = (await catRes.json().catch(() => ({}))) as {
    categories?: Array<{ slug: string; labelVi?: string; name?: string; status?: string }>;
  };
  const categories = (catData.categories ?? [])
    .filter((c) => !c.status || c.status === "active")
    .map((c) => ({
      id: c.slug,
      slug: c.slug,
      name: c.labelVi || c.name || c.slug,
    }));
  return Response.json({ categories });
}

async function handleIndexedUrls(req: Request, search: string): Promise<Response> {
  const origin = siteOrigin();
  const headers = buildForwardHeaders(req);
  const res = await fetchUpstream(
    `/api/autoseo/indexed-urls${search}`,
    { method: "GET", headers },
    4000,
  );
  if (res && res.ok) {
    return relayJsonResponse(res, origin);
  }

  // Fallback to paginated /articles so indexed-urls works even if upstream endpoint fails
  const url = new URL(req.url);
  const requestedLimit = Math.max(
    1,
    Math.min(500, Number.parseInt(url.searchParams.get("limit") || "100", 10) || 100),
  );
  const items: Array<{ id: string; slug: string; title: string; canonicalUrl: string }> = [];
  const seen = new Set<string>();
  let cursor: { createdAt: string; id: string } | undefined;

  while (items.length < requestedLimit) {
    const batchLimit = Math.min(100, requestedLimit - items.length);
    const query = cursor
      ? `/articles?limit=${batchLimit}&fields=summary&cursor_created_at=${encodeURIComponent(cursor.createdAt)}&cursor_id=${encodeURIComponent(cursor.id)}`
      : `/articles?limit=${batchLimit}&fields=summary`;
    const artRes = await fetchApi(query, { cache: "no-store" });
    if (!artRes.ok) break;
    const payload = (await artRes.json().catch(() => ({}))) as {
      rows?: Array<{ id: string; slug?: string; title: string }>;
      nextCursor?: { createdAt: string; id: string };
    };
    const rows = payload.rows ?? [];
    if (rows.length === 0) break;
    for (const row of rows) {
      const slugOrId = row.slug || row.id;
      if (seen.has(slugOrId)) continue;
      seen.add(slugOrId);
      items.push({
        id: row.id,
        slug: slugOrId,
        title: cleanText(row.title) || slugOrId,
        canonicalUrl: `${origin}/bai-viet/${slugOrId}`,
      });
    }
    if (!payload.nextCursor) break;
    cursor = payload.nextCursor;
  }

  return Response.json({ items });
}

type RouteContext = {
  params: Promise<{ action: string[] }> | { action: string[] };
};

export async function GET(req: Request, context: RouteContext): Promise<Response> {
  const { action: segments } = await Promise.resolve(context.params);
  const action = (segments || []).join("/").replace(/\/+$/, "");
  const url = new URL(req.url);

  if (action === "health") {
    return handleHealth();
  }
  if (action === "categories") {
    return handleCategories(req);
  }
  if (action === "indexed-urls") {
    return handleIndexedUrls(req, url.search);
  }
  return Response.json({ success: false, error: `Unsupported action: ${action}` }, { status: 404 });
}

export async function POST(req: Request, context: RouteContext): Promise<Response> {
  const { action: segments } = await Promise.resolve(context.params);
  const action = (segments || []).join("/").replace(/\/+$/, "");
  if (action !== "publish") {
    return Response.json({ success: false, error: `Unsupported action: ${action}` }, { status: 404 });
  }

  const rawBody = await req.text();
  const headers = buildForwardHeaders(req);
  if (!headers["content-type"]) {
    headers["content-type"] = "application/json";
  }

  const res = await fetchUpstream(
    "/api/autoseo/publish",
    {
      method: "POST",
      headers,
      body: rawBody,
    },
    8000,
  );
  if (!res) {
    return Response.json(
      { success: false, error: "Upstream MStudio API unavailable" },
      { status: 502 },
    );
  }
  return relayJsonResponse(res, siteOrigin());
}

export async function DELETE(req: Request, context: RouteContext): Promise<Response> {
  const { action: segments } = await Promise.resolve(context.params);
  const action = (segments || []).join("/").replace(/\/+$/, "");
  if (!action.startsWith("articles/")) {
    return Response.json({ success: false, error: `Unsupported action: ${action}` }, { status: 404 });
  }

  const headers = buildForwardHeaders(req);
  const res = await fetchUpstream(
    `/api/autoseo/${action}`,
    {
      method: "DELETE",
      headers,
    },
    6000,
  );
  if (!res) {
    return Response.json(
      { success: false, error: "Upstream MStudio API unavailable" },
      { status: 502 },
    );
  }
  return relayJsonResponse(res, siteOrigin());
}
