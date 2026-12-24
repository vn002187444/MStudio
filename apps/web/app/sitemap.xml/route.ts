import { fetchApi } from "../../lib/api";
import { buildSitemap, siteOrigin } from "../../lib/seo";
import type { SitemapEntry } from "../../lib/seo";

/**
 * /sitemap.xml — routes công khai + toàn bộ bài published từ API.
 * Ưu tiên GET /articles/sitemap?limit=50000 (1 request nhẹ, không body),
 * tự động fallback phân trang cursor /articles?limit=100 nếu upstream cũ.
 */
const STATIC_PATHS: Array<{ loc: string; changefreq: SitemapEntry["changefreq"]; priority: number }> = [
  { loc: "/", changefreq: "hourly", priority: 1.0 },
  { loc: "/moi-nhat", changefreq: "hourly", priority: 0.9 },
  { loc: "/dang-nong", changefreq: "hourly", priority: 0.8 },
  { loc: "/danh-cho-ban", changefreq: "daily", priority: 0.6 },
  { loc: "/ai-channel", changefreq: "hourly", priority: 0.9 },
  { loc: "/thoi-su", changefreq: "hourly", priority: 0.8 },
  { loc: "/kinh-doanh", changefreq: "hourly", priority: 0.8 },
  { loc: "/cong-nghe", changefreq: "hourly", priority: 0.8 },
  { loc: "/the-thao", changefreq: "hourly", priority: 0.8 },
  { loc: "/giai-tri", changefreq: "hourly", priority: 0.7 },
  { loc: "/suc-khoe", changefreq: "hourly", priority: 0.7 },
  { loc: "/giao-duc", changefreq: "hourly", priority: 0.7 },
  { loc: "/xe", changefreq: "hourly", priority: 0.7 },
  { loc: "/doi-song", changefreq: "hourly", priority: 0.7 },
  { loc: "/kham-pha", changefreq: "hourly", priority: 0.7 },
  { loc: "/goc-toi", changefreq: "daily", priority: 0.6 },
  { loc: "/gioi-thieu", changefreq: "monthly", priority: 0.5 },
  { loc: "/lien-he", changefreq: "monthly", priority: 0.5 },
  { loc: "/chinh-sach-bao-mat", changefreq: "monthly", priority: 0.5 },
  { loc: "/dieu-khoan-su-dung", changefreq: "monthly", priority: 0.5 },
];

interface SitemapArticleRow {
  id: string;
  slug?: string | null;
  canonicalUrl?: string | null;
  updatedAt?: string | null;
}

interface PagedArticlesResponse {
  rows?: SitemapArticleRow[];
  nextCursor?: { createdAt: string; id: string };
}

function formatLastMod(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== "string") return undefined;
  let normalized = raw.trim();
  if (!normalized) return undefined;
  // Convert SQLite space-separated timestamps ("2026-10-12 19:45:14") to W3C ISO-8601 UTC
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(normalized)) {
    normalized = normalized.replace(" ", "T");
    if (!/(Z|[+-]\d{2}:\d{2})$/i.test(normalized)) {
      normalized += "Z";
    }
  }
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return undefined;
  const year = d.getUTCFullYear();
  if (year < 2000 || year > 2030) return undefined;
  return d.toISOString();
}

function resolveCanonicalArticleLoc(origin: string, article: SitemapArticleRow): string {
  const slugOrId = (article.slug || article.id || "").trim();
  if (article.canonicalUrl && article.canonicalUrl.startsWith(`${origin}/bai-viet/`)) {
    return article.canonicalUrl.replace(/\/+$/, "");
  }
  return `${origin}/bai-viet/${slugOrId}`;
}

const SITEMAP_SHARD_SIZE = 2500;

function buildSitemapIndexXml(origin: string, shardCount: number): string {
  const nowIso = new Date().toISOString();
  const rows: string[] = [];
  for (let i = 1; i <= shardCount; i++) {
    rows.push(`  <sitemap><loc>${origin}/sitemap.xml?page=${i}</loc><lastmod>${nowIso}</lastmod></sitemap>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${rows.join("\n")}\n</sitemapindex>`;
}

export async function GET(request?: Request) {
  const pageParam = request ? Number(new URL(request.url).searchParams.get("page") || "0") : 0;
  const origin = siteOrigin();
  const entries: SitemapEntry[] = [];
  const seenLocs = new Set<string>();

  const pushEntry = (entry: SitemapEntry) => {
    if (seenLocs.has(entry.loc)) return;
    seenLocs.add(entry.loc);
    entries.push(entry);
  };

  for (const item of STATIC_PATHS) {
    pushEntry({
      loc: `${origin}${item.loc}`,
      changefreq: item.changefreq,
      priority: item.priority,
    });
  }

  try {
    let articleRows: SitemapArticleRow[] = [];

    // 1. Lightweight dedicated sitemap endpoint (all published articles in 1 request)
    const sitemapRes = await fetchApi("/articles/sitemap?limit=50000", {
      next: { revalidate: 300 },
      timeoutMs: 12000,
    });
    if (sitemapRes.ok) {
      const payload = (await sitemapRes.json()) as PagedArticlesResponse;
      if (Array.isArray(payload.rows) && payload.rows.length > 0) {
        articleRows = payload.rows;
      }
    }

    // 2. Fallback: paginate /articles?limit=100&fields=summary if /articles/sitemap returned empty
    if (articleRows.length === 0) {
      let cursor: { createdAt: string; id: string } | undefined;
      for (let page = 0; page < 40; page++) {
        const query = cursor
          ? `/articles?limit=100&fields=summary&cursor_created_at=${encodeURIComponent(cursor.createdAt)}&cursor_id=${encodeURIComponent(cursor.id)}`
          : "/articles?limit=100&fields=summary";
        const res = await fetchApi(query, { next: { revalidate: 300 } });
        if (!res.ok) break;
        const payload = (await res.json()) as PagedArticlesResponse;
        const rows = payload.rows ?? [];
        if (rows.length === 0) break;
        articleRows.push(...rows);
        if (!payload.nextCursor) break;
        cursor = payload.nextCursor;
      }
    }

    for (const article of articleRows) {
      if (!article.id && !article.slug) continue;
      pushEntry({
        loc: resolveCanonicalArticleLoc(origin, article),
        lastmod: formatLastMod(article.updatedAt),
        changefreq: "weekly",
        priority: 0.7,
      });
    }
  } catch {
    // API down: sitemap vẫn serve routes tĩnh (không 500).
  }

  // Tách thành Sitemap Index khi > 2,500 URL để tránh file XML 11MB+ gây đứt kết nối crawler
  if (entries.length > SITEMAP_SHARD_SIZE) {
    const totalShards = Math.ceil(entries.length / SITEMAP_SHARD_SIZE);
    if (!Number.isInteger(pageParam) || pageParam < 1 || pageParam > totalShards) {
      return new Response(buildSitemapIndexXml(origin, totalShards), {
        headers: {
          "content-type": "application/xml; charset=utf-8",
          "cache-control": "public, max-age=300, s-maxage=600",
        },
      });
    }
    const start = (pageParam - 1) * SITEMAP_SHARD_SIZE;
    const shardEntries = entries.slice(start, start + SITEMAP_SHARD_SIZE);
    return new Response(buildSitemap(shardEntries), {
      headers: {
        "content-type": "application/xml; charset=utf-8",
        "cache-control": "public, max-age=300, s-maxage=600",
      },
    });
  }

  return new Response(buildSitemap(entries), {
    headers: {
      "content-type": "application/xml; charset=utf-8",
      "cache-control": "public, max-age=300, s-maxage=600",
    },
  });
}
