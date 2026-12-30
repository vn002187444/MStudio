import vinextHandler from "vinext/server/fetch-handler";

export default {
  async fetch(request: Request, env: any, ctx: any): Promise<Response> {
    const ua = request.headers.get("user-agent") ?? "";

    // (1) Nginx-SSL Early Hints probe: short-circuit matching probe UAs with 204 (0.01ms CPU).
    if (ua.toLowerCase().includes("nginx-ssl early hints")) {
      return new Response(null, { status: 204 });
    }

    // (2) Block aggressive scraper bots before edgeCache/vinextHandler.
    if (/Reflectionbot|Bytespider|PetalBot|Amazonbot|SemrushBot|AhrefsBot|MJ12bot|DotBot|BLEXBot|DataForSeoBot|MegaIndex|SerpstatBot/i.test(ua)) {
      return new Response("Access Forbidden: Aggressive scraper bot blocked.", {
        status: 403,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "X-Robots-Tag": "noindex, nofollow",
        },
      });
    }

    const url = new URL(request.url);

    // 0. Fast-path Healthcheck endpoint (JSON < 200B, không render 404 HTML 108KB)
    if (request.method === "GET" && (url.pathname === "/health" || url.pathname === "/api/health")) {
      return new Response(
        JSON.stringify({
          status: "ok",
          service: "mstudio-web",
          timestamp: new Date().toISOString(),
        }),
        {
          status: 200,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
          },
        }
      );
    }

    // 0b. Chuẩn hóa /rss.xml và /rss -> 301 sang /feed.xml cho các trình đọc RSS/Aggregator
    if (request.method === "GET" && (url.pathname === "/rss.xml" || url.pathname === "/rss")) {
      return new Response(null, {
        status: 301,
        headers: {
          Location: new URL("/feed.xml", request.url).toString(),
          "Cache-Control": "public, max-age=86400",
        },
      });
    }

    // 1. Chuẩn hóa trailing slash: chuyển hướng 301 vĩnh viễn sang URL tuyệt đối (SEO Canonicalization)
    if (url.pathname.length > 1 && url.pathname.endsWith("/")) {
      const cleanPath = url.pathname.replace(/\/+$/, "");
      const targetUrl = new URL(cleanPath + url.search, request.url);
      return new Response(null, {
        status: 301,
        headers: {
          Location: targetUrl.toString(),
          "Cache-Control": "public, max-age=31536000, immutable",
        },
      });
    }

    const isPublicCacheable =
      request.method === "GET" &&
      (url.pathname === "/" ||
        url.pathname === "/sitemap.xml" ||
        url.pathname === "/sitemap-news.xml" ||
        url.pathname === "/sitemap-categories.xml" ||
        url.pathname === "/llms.txt" ||
        url.pathname === "/feed.xml" ||
        url.pathname === "/en" ||
      url.pathname.startsWith("/en/") ||
      url.pathname.startsWith("/bai-viet/") ||
        url.pathname.startsWith("/chuyen-muc/") ||
        url.pathname.startsWith("/moi-nhat") ||
        url.pathname.startsWith("/goc-toi") ||
        url.pathname.startsWith("/blockchain") ||
        url.pathname.startsWith("/kinh-doanh") ||
        url.pathname.startsWith("/thoi-su") ||
        url.pathname.startsWith("/cong-nghe") ||
        url.pathname.startsWith("/kinh-te") ||
        url.pathname.startsWith("/khoa-hoc") ||
        url.pathname.startsWith("/the-thao") ||
        url.pathname.startsWith("/the-gioi") ||
        url.pathname.startsWith("/doi-song") ||
        url.pathname.startsWith("/giai-tri") ||
        url.pathname.startsWith("/ai-channel"));

    const edgeCache =
      isPublicCacheable && typeof caches !== "undefined"
        ? (caches as unknown as { default?: Cache }).default
        : undefined;
    const cacheUrl = new URL(url.toString());
    for (const key of ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "fbclid", "gclid"]) {
      cacheUrl.searchParams.delete(key);
    }
    const cacheKey = edgeCache ? new Request(cacheUrl.toString(), { method: "GET" }) : undefined;

    if (edgeCache && cacheKey) {
      try {
        const cached = await edgeCache.match(cacheKey);
        if (cached) {
          const hitHeaders = new Headers(cached.headers);
          hitHeaders.set("X-Edge-Cache", "HIT");
          return new Response(cached.body, {
            status: cached.status,
            statusText: cached.statusText,
            headers: hitHeaders,
          });
        }
      } catch {
        // Cache API read failure must not 503 the Worker.
      }
    }

    let response: Response;
    try {
      response = await (vinextHandler as any).fetch(request, env, ctx);
    } catch (err) {
      console.error("[mstudio-edge] ssr error:", url.pathname, err);
      return new Response("Service temporarily unavailable", {
        status: 503,
        headers: {
          "Retry-After": "5",
          "Cache-Control": "no-store",
          "Content-Type": "text/plain; charset=utf-8",
        },
      });
    }

    // Cache-Control Edge Header for public pages & sitemaps to achieve sub-100ms TTFB
    if (response.status === 200 && isPublicCacheable) {
      const headers = new Headers(response.headers);
      const isFeedOrSitemap =
        url.pathname.endsWith(".xml") || url.pathname === "/llms.txt";
      const isArticlePage =
        url.pathname.startsWith("/bai-viet/") ||
        url.pathname.startsWith("/en/bai-viet/");
      const cacheControl = isArticlePage
        ? "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400"
        : isFeedOrSitemap
          ? "public, max-age=300, s-maxage=900, stale-while-revalidate=3600"
          : "public, max-age=60, s-maxage=300, stale-while-revalidate=1800";
      headers.set("Cache-Control", cacheControl);
      headers.set("X-Edge-Cache", "MISS");
      const cachedResponse = new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
      if (edgeCache && cacheKey && !headers.has("set-cookie")) {
        try {
          ctx?.waitUntil?.(edgeCache.put(cacheKey, cachedResponse.clone()));
        } catch {
          // Cache API write failure must not 503 the Worker.
        }
      }
      return cachedResponse;
    }

    return response;
  },
};
