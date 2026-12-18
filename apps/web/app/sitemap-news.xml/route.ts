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
 * theo brand (vi). Sử dụng fetchApi để tự động fallback khi Primary API bận.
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

export async function GET() {
  const origin = siteOrigin();
  const entries: NewsSitemapEntry[] = [];
  const seenLocs = new Set<string>();

  try {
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
          title: cleanText(article.title) || article.title,
          publicationDate: article.updatedAt,
          publicationName: "MStudio Channel",
          language: "vi",
        });
      }

      if (reachedOlderThanWindow || !payload.nextCursor || entries.length >= 1000) break;
      cursor = payload.nextCursor;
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
