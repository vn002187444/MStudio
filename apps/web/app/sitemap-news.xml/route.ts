import { cleanText } from "@mstudio/ui";
import { fetchApi } from "../../lib/api";
import {
  buildNewsSitemap,
  isWithinNewsWindow,
  siteOrigin,
} from "../../lib/seo";
import type { NewsSitemapEntry } from "../../lib/seo";

/**
 * /sitemap-news.xml (Google News) — bài published trong cửa sổ 48h
 * theo NEWS_WINDOW_MS của packages/seo. Publication name/ ngôn ngữ
 * theo brand (vi). Ưu tiên endpoint /articles/news-sitemap lọc 48h tại
 * SQLite (payload siêu nhẹ), tự động fallback sang phân trang /articles khi cần.
 */
interface PublishedArticle {
  id: string;
  slug?: string;
  title: string;
  updatedAt: string;
}

interface PagedArticlesResponse {
  rows?: PublishedArticle[];
  nextCursor?: { createdAt: string; id: string };
}

const FOREIGN_ARTIFACT_RE = /[\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF\u0400-\u04FF\u0600-\u06FF\uFFFD]+/g;

function sanitizeNewsTitle(raw: string): string {
  const cleaned = cleanText(raw) || raw;
  return cleaned
    .replace(FOREIGN_ARTIFACT_RE, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export async function GET() {
  const origin = siteOrigin();
  const entries: NewsSitemapEntry[] = [];
  const seenLocs = new Set<string>();

  const pushRows = (rows: PublishedArticle[]): boolean => {
    let reachedOlderThanWindow = false;
    for (const article of rows) {
      if (!isWithinNewsWindow(article.updatedAt)) {
        reachedOlderThanWindow = true;
        continue;
      }
      const loc = `${origin}/bai-viet/${article.slug || article.id}`;
      if (seenLocs.has(loc)) continue;
      seenLocs.add(loc);
      entries.push({
        loc,
        title: sanitizeNewsTitle(article.title) || article.title,
        publicationDate: article.updatedAt,
        publicationName: "MStudio Channel",
        language: "vi",
      });
    }
    return reachedOlderThanWindow;
  };

  try {
    let usedFastEndpoint = false;
    const fastRes = await fetchApi("/articles/news-sitemap?hours=48&limit=1000", {
      next: { revalidate: 300 },
    });
    if (fastRes.ok) {
      const fastPayload = (await fastRes.json()) as PagedArticlesResponse;
      if (Array.isArray(fastPayload.rows)) {
        pushRows(fastPayload.rows);
        usedFastEndpoint = true;
      }
    }

    if (!usedFastEndpoint) {
      let cursor: { createdAt: string; id: string } | undefined;
      for (let page = 0; page < 10; page++) {
        const query = cursor
          ? `/articles?limit=100&fields=summary&cursor_created_at=${encodeURIComponent(cursor.createdAt)}&cursor_id=${encodeURIComponent(cursor.id)}`
          : "/articles?limit=100&fields=summary";
        const response = await fetchApi(query, {
          next: { revalidate: 300 },
        });
        if (!response.ok) break;
        const payload = (await response.json()) as PagedArticlesResponse;
        const rows = payload.rows ?? [];
        if (rows.length === 0) break;

        const reachedOlderThanWindow = pushRows(rows);
        if (reachedOlderThanWindow || !payload.nextCursor || entries.length >= 1000) break;
        cursor = payload.nextCursor;
      }
    }
  } catch {
    // API down: news sitemap rỗng (không 500).
  }

  return new Response(buildNewsSitemap(entries), {
    headers: {
      "content-type": "application/xml; charset=utf-8",
      "cache-control": "public, max-age=180, s-maxage=300, stale-while-revalidate=600",
    },
  });
}
