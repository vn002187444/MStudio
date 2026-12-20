/**
 * Static-asset backed OG image handler (replaces CPU-heavy @vercel/og Satori/resvg WASM
 * that triggered Cloudflare Workers Error 1102 / 503 on free tier).
 */
export const runtime = "edge";

export async function GET(request: Request): Promise<Response> {
  const assetUrl = new URL("/og-cover.png", request.url);
  const res = await fetch(assetUrl.toString(), {
    signal: AbortSignal.timeout(4500),
  });
  if (!res.ok) {
    return new Response("OG image unavailable", { status: 502 });
  }
  const buf = await res.arrayBuffer();
  return new Response(buf, {
    status: 200,
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=86400, s-maxage=604800, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
