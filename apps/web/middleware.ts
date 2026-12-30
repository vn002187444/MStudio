import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

// 🛑 Danh sách scraper bot càn quét quá khích cần chặn đứng ngay lập tức tại Edge
const BLOCKED_BOT_REGEX = /Reflectionbot|Bytespider|PetalBot|Amazonbot|SemrushBot|AhrefsBot|MJ12bot|DotBot|BLEXBot|DataForSeoBot|MegaIndex|SerpstatBot/i;

// 🟢 Danh sách AI Search & SEO Indexers chính thống được chào đón
const ALLOWED_AI_SEARCH_BOT_REGEX = /GPTBot|OAI-SearchBot|ClaudeBot|PerplexityBot|Applebot|Googlebot|Bingbot/i;

export function middleware(request: NextRequest) {
  const userAgent = request.headers.get("user-agent") || "";

  // 1. Chặn đứng abusive scrapers ngay tại Edge (0.01ms CPU, không tốn tài nguyên SSR/Worker)
  if (BLOCKED_BOT_REGEX.test(userAgent)) {
    return new NextResponse("Access Forbidden: Aggressive scraper bot blocked.", {
      status: 403,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "X-Robots-Tag": "noindex, nofollow",
      },
    });
  }

  const pathname = request.nextUrl.pathname;

  // Serve static pre-rendered OG cover for /opengraph-image (0ms CPU, avoids Worker 1102 503 & self-fetch 502)
  if (pathname === "/opengraph-image" || pathname === "/opengraph-image/" || pathname.endsWith("/opengraph-image")) {
    const res = NextResponse.rewrite(new URL("/og-cover.png", request.url));
    res.headers.set("Cache-Control", "public, max-age=86400, s-maxage=604800, immutable");
    res.headers.set("X-Content-Type-Options", "nosniff");
    return res;
  }

  // 301 redirect legacy /bai-viet & /blog index routes -> /moi-nhat (tránh 404)
  if (pathname === "/bai-viet" || pathname === "/bai-viet/" || pathname === "/blog" || pathname === "/blog/") {
    return NextResponse.redirect(new URL("/moi-nhat", request.url), 301);
  }

  const response = NextResponse.next();
  response.headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "SAMEORIGIN");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  // W4-08/W4 security 7/7: isolate the browsing context group (Spectre/COOP).
  response.headers.set("Cross-Origin-Opener-Policy", "same-origin");
  response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), interest-cohort=()");
  response.headers.set(
    "Content-Security-Policy",
    "default-src 'self' https:; img-src 'self' https: data: blob:; script-src 'self' 'unsafe-inline' https://www.googletagmanager.com https://www.google-analytics.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; frame-ancestors 'self';"
  );

  // Gắn cờ nhận diện cho AI Search Bots hợp lệ
  if (ALLOWED_AI_SEARCH_BOT_REGEX.test(userAgent)) {
    response.headers.set("X-AI-Bot-Status", "allowed-indexer");
  }

  // Cloudflare Edge Cache-Control for public reader routes
  if (
    pathname === "/" ||
    pathname === "/en" ||
    pathname.startsWith("/en/") ||
    pathname.startsWith("/bai-viet/") ||
    pathname.startsWith("/chuyen-muc/") ||
    pathname.startsWith("/thoi-su") ||
    pathname.startsWith("/cong-nghe") ||
    pathname.startsWith("/kinh-te") ||
    pathname.startsWith("/khoa-hoc") ||
    pathname.startsWith("/the-thao") ||
    pathname.startsWith("/the-gioi") ||
    pathname.startsWith("/doi-song") ||
    pathname.startsWith("/giai-tri") ||
    pathname.startsWith("/ai-channel") ||
    pathname.startsWith("/goc-toi")
  ) {
    response.headers.set(
      "Cache-Control",
      "public, max-age=0, s-maxage=60, stale-while-revalidate=300"
    );
  }

  return response;
}
