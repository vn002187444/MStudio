import { cache, Suspense } from "react";
import type { PublishedArticleRecord } from "../../lib/contracts";
import { fetchApi } from "../../lib/api";
import {
  CompactNewsCard,
  FeaturedCard,
  LeadStoryCard,
} from "../../components/article/news-card";
import {
  CATEGORY_NAMES,
  formatRelativeTime,
  stripHtml,
} from "../../lib/format";
import { StoriesRail } from "../../components/navigation/stories-rail";
import {
  Hero3D,
  BentoMarketStrip,
  AIBenchmarkWidget,
  CrisisTimeline,
  ScienceDataBox,
  cleanText,
  AmbientGlow,
} from "@mstudio/ui";
import { HomeStreamClient } from "../../components/widgets/home-stream";

export const revalidate = 60;

interface ArticlesResponse {
  rows: PublishedArticleRecord[];
  nextCursor?: { createdAt: string; id: string };
}

const fetchLatest = cache(async (limit = 24): Promise<{ rows: PublishedArticleRecord[]; nextCursor?: { createdAt: string; id: string } }> => {
  try {
    const response = await fetchApi(`/articles?limit=${limit}`, {
      next: { revalidate: 60 },
    });
    if (!response.ok) return { rows: [] };
    const payload = (await response.json()) as ArticlesResponse;
    return {
      rows: Array.isArray(payload.rows) ? payload.rows : [],
      nextCursor: payload.nextCursor,
    };
  } catch {
    return { rows: [] };
  }
});

async function fetchCategory(category: string, limit = 4): Promise<PublishedArticleRecord[]> {
  try {
    const response = await fetchApi(`/articles?category=${encodeURIComponent(category)}&limit=${limit}`, {
      next: { revalidate: 60 },
    });
    if (!response.ok) return [];
    const payload = (await response.json()) as ArticlesResponse;
    return Array.isArray(payload.rows) ? payload.rows : [];
  } catch {
    return [];
  }
}

async function BreakingNewsTicker() {
  const latestData = await fetchLatest(16);
  const rawArticles = Array.isArray(latestData?.rows) ? latestData.rows : [];
  const breakingArticle = rawArticles.find((a) => a?.isBreaking);
  if (!breakingArticle) return null;
  return (
    <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 w-full max-w-4xl px-4">
      <aside
        aria-label="Tin nóng khẩn cấp"
        className="glass-shell rounded-full px-4 py-2 flex items-center gap-4 border border-rose-500/30 shadow-2xl bg-slate-900/90 [html.light_&]:bg-white/95 backdrop-blur-xl"
      >
        <span className="bg-rose-600 text-white text-[10px] font-bold px-2 py-0.5 rounded uppercase tracking-wider shrink-0 shadow">
          TIN NÓNG
        </span>
        <a
          href={`/bai-viet/${breakingArticle.slug || breakingArticle.id}`}
          className="text-white [html.light_&]:text-slate-900 hover:text-cyan-300 [html.light_&]:hover:text-cyan-700 font-semibold truncate transition-colors text-xs md:text-sm"
        >
          {cleanText(breakingArticle.title)}
        </a>
      </aside>
    </div>
  );
}

export default function PublicHomePage() {
  return (
    <main className="home-main min-h-screen bg-[#07080B] text-slate-100 [html.light_&]:bg-slate-50 [html.light_&]:text-slate-900" id="main-content">
      <h1 className="visually-hidden">MStudio Channel — Tạp chí tin tức công nghệ và đa nguồn</h1>

      {/* ── 1. Editorial 3D Hero Section (renders synchronously on first byte for optimal LCP) ── */}
      <section className="home-hero-section relative w-full h-[40vh] min-h-[340px] md:h-[46vh] md:min-h-[380px] border-b border-white/10 [html.light_&]:border-slate-200 bg-[#07080B] [html.light_&]:bg-slate-100 overflow-hidden">
        <Hero3D className="absolute inset-0" />

        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center pointer-events-none p-4 text-center">
          <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-cyan-950/80 [html.light_&]:bg-cyan-50 border border-cyan-500/40 text-cyan-300 [html.light_&]:text-cyan-800 text-xs font-mono font-bold uppercase tracking-wider mb-3 shadow-lg">
            <span className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse" />
            Ấn Phẩm Thế Hệ Mới 2026
          </div>
          <h2 className="text-3xl md:text-5xl font-black tracking-tight text-white [html.light_&]:text-slate-900 mb-3">
            Tương Lai Của Tin Tức
          </h2>
          <p className="text-sm md:text-base text-slate-200 [html.light_&]:text-slate-700 max-w-2xl font-medium leading-relaxed">
            Nền tảng báo chí evidence-first. Khám phá sự thật qua lăng kính trí tuệ nhân tạo và đối chiếu đa nguồn thời gian thực.
          </p>
        </div>

        <Suspense fallback={null}>
          <BreakingNewsTicker />
        </Suspense>
      </section>

      <Suspense
        fallback={
          <div className="container-content py-16 text-center text-sm text-slate-400 min-h-[600px]">
            Đang nạp dòng tin mới nhất…
          </div>
        }
      >
        <HomeArticlesSection />
      </Suspense>
    </main>
  );
}

async function HomeArticlesSection() {
  try {
    // Consolidate into a single batched fetch (16 items keeps initial HTML/RSC compact and fast)
    const latestData = await fetchLatest(16);
    const rawArticles = Array.isArray(latestData?.rows) ? latestData.rows : [];
    // Strip unused body text so RSC payload and Worker CPU stay minimal on list views
    const articles = rawArticles.map((a) => ({ ...a, body: "" }));

    const techArticles = articles.filter(a => a.categorySlug === "cong-nghe" || a.categorySlug === "ai-channel");
    const darkArticles = articles.filter(a => a.categorySlug === "goc-toi" || a.categorySlug === "the-gioi");
    const bizArticles = articles.filter(a => a.categorySlug === "kinh-doanh" || a.categorySlug === "kinh-te");
    const heroArticle = articles[0];
    const centerSubArticles = articles.slice(1, 3);
    const fastStreamArticles = articles.slice(3, 7);
    const editorialArticles = articles.slice(7, 10);
    const featuredStrip = articles.slice(10, 14);
    const mainStream = articles.slice(14);

  return (
    <>

      {/* ── 2. Stories Rail 24h for Fast Glance ── */}
      <div className="border-b border-white/10 [html.light_&]:border-slate-200 bg-slate-950/95 [html.light_&]:bg-white/95">
        <div className="container-content max-w-[var(--container)] mx-auto">
          <StoriesRail articles={articles.slice(0, 6)} />
        </div>
      </div>

      {/* ── 3. Content Section ── */}
      <div className="relative pt-8 pb-28 overflow-hidden">
        {/* Ambient Glows (desktop only to keep mobile compositor fast) */}
        <AmbientGlow color="rgba(37,99,235,0.15)" size={600} className="hidden md:block -top-40 -left-40 pointer-events-none" />
        <AmbientGlow color="rgba(6,182,212,0.12)" size={500} className="hidden md:block top-1/3 -right-40 pointer-events-none" />
        <AmbientGlow color="rgba(168,85,247,0.12)" size={550} className="hidden md:block top-2/3 -left-40 pointer-events-none" />

        <div className="container-content w-full relative z-10 space-y-12">
          
          {/* Live Market Ticker Strip (VN30, Global 30, Top 20 Crypto) */}
          <div className="w-full">
            <BentoMarketStrip />
          </div>

          {/* ── 4. Master 3-Column Bento Grid Trên PC (Bố Cục 3 Cột Chuẩn: 3 - 6 - 3 cols) ── */}
          <section className="cv-auto" aria-label="Khu vực tin chính" >
            <div className="bento-grid-363 items-stretch">
              
              {/* ── Cột 1 (Trái: 3 cols / 25%): Tin nhanh 24/7, AI Benchmark mini ── */}
              <div className="bento-col-3 bg-slate-900/95 border border-white/10 p-5 rounded-3xl shadow-xl flex flex-col justify-start space-y-6">
                <div className="space-y-4">
                  {/* Realtime Fast News Stream Header */}
                  <div>
                    <div className="flex items-center justify-between pb-3 border-b border-white/10 mb-3">
                      <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-cyan-400 animate-pulse" />
                        <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-cyan-300">
                          Tin Nhanh 24/7
                        </h3>
                      </div>
                      <span className="text-[10px] font-mono text-cyan-400/80 uppercase font-semibold">
                        Realtime
                      </span>
                    </div>

                    <div className="space-y-2">
                      {fastStreamArticles.map((art) => (
                        <article
                          key={art.id}
                          className="group/item flex flex-col gap-1 py-2 border-b border-white/5 last:border-b-0 hover:bg-white/[0.03] rounded-lg px-2 -mx-2 transition-all duration-200"
                        >
                          <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-slate-400">
                            <span className="text-cyan-400 font-bold">
                              {formatRelativeTime(art.updatedAt)}
                            </span>
                            {art.categorySlug && (
                              <span className="text-slate-400 uppercase tracking-wider font-semibold">
                                {CATEGORY_NAMES[art.categorySlug] || art.categorySlug}
                              </span>
                            )}
                          </div>
                          <h4 className="text-xs font-semibold text-slate-200 group-hover/item:text-cyan-300 line-clamp-2 transition-colors leading-snug">
                            <a href={`/bai-viet/${art.slug || art.id}`}>
                              {cleanText(art.title)}
                            </a>
                          </h4>
                        </article>
                      ))}
                    </div>
                  </div>
                </div>

                {/* AI Benchmark Mini Widget */}
                <div className="pt-2">
                  <AIBenchmarkWidget
                    title="AI Benchmark 2026"
                    className="!p-4 border-cyan-500/30"
                  />
                </div>
              </div>

              {/* ── Cột 2 (Giữa: 6 cols / 50%): Lead Story 16:9 + 2 Featured Sub-Cards ── */}
              <div className="bento-col-6 p-0 overflow-visible bg-transparent border-none flex flex-col justify-between">
                {/* Primary Lead Story Card */}
                {heroArticle ? (
                  <LeadStoryCard article={heroArticle} layout="vertical" priority />
                ) : (
                  <div className="h-full flex items-center justify-center p-8 bg-slate-900/60 rounded-[var(--bento-radius-outer)] border border-white/10">
                    <p className="text-slate-400">Đang cập nhật bài viết mới nhất…</p>
                  </div>
                )}

                {/* 2 Sub-Featured Cards below Lead Story for rich editorial density */}
                {centerSubArticles.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-4">
                    {centerSubArticles.map((article) => (
                      <FeaturedCard key={article.id} article={article} />
                    ))}
                  </div>
                )}
              </div>

              {/* ── Cột 3 (Phải: 3 cols / 25%): Tiêu điểm biên tập, Quick tags, Crisis Timeline ── */}
              <div className="bento-col-3 bg-slate-900/95 border border-white/10 p-5 rounded-3xl shadow-xl flex flex-col justify-start space-y-6">
                <div>
                  <div className="flex items-center justify-between pb-3 border-b border-white/10 mb-3">
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-amber-400 animate-pulse" />
                      <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-white">
                        Tiêu Điểm Biên Tập
                      </h3>
                    </div>
                    <span className="text-[10px] font-mono text-amber-400 font-bold uppercase">
                      Tuyển chọn
                    </span>
                  </div>

                  <div className="flex flex-col divide-y divide-white/5">
                    {editorialArticles.map((art) => (
                      <CompactNewsCard key={art.id} article={art} showThumbnail={false} />
                    ))}
                  </div>
                </div>

                {/* Category Fast Access Shortcuts */}
                <div className="pt-2">
                  <div className="text-[10px] font-mono uppercase tracking-widest text-slate-400 mb-2 font-bold">
                    Chuyên mục nhanh
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <a
                      href="/chuyen-muc/cong-nghe"
                      className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-cyan-950/70 border border-cyan-500/40 text-cyan-300 hover:bg-cyan-900 transition-colors"
                    >
                      #CôngNghệ
                    </a>
                    <a
                      href="/chuyen-muc/goc-toi"
                      className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-purple-950/70 border border-purple-500/40 text-purple-300 hover:bg-purple-900 transition-colors"
                    >
                      #GócTối
                    </a>
                    <a
                      href="/chuyen-muc/kinh-doanh"
                      className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-emerald-950/70 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-900 transition-colors"
                    >
                      #KinhDoanh
                    </a>
                    <a
                      href="/chuyen-muc/blockchain"
                      className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-amber-950/70 border border-amber-500/40 text-amber-300 hover:bg-amber-900 transition-colors"
                    >
                      #Blockchain
                    </a>
                  </div>
                </div>

                {/* Crisis Timeline Live Briefing */}
                <CrisisTimeline className="!p-4 border-amber-500/30" title="Diễn biến nóng 24h" />
              </div>

            </div>
          </section>

          {/* ── 5. Spotlight Hub: 3 Cột Chuyên Đề Cân Đối (4 - 4 - 4 cols) ── */}
          <section className="mt-14 cv-auto" aria-label="Chuyên đề tiêu điểm">
            <div className="flex items-center justify-between mb-6 px-1">
              <div>
                <h2 className="text-2xl md:text-3xl font-black tracking-tight text-white flex items-center gap-3">
                  <span className="text-cyan-400">⚡</span> Chuyên Đề Tiêu Điểm
                </h2>
                <p className="text-xs text-slate-400 font-medium mt-1">
                  Phân tích chuyên sâu từ các luồng dữ liệu độc quyền đa nguồn
                </p>
              </div>
              <a
                href="/chuyen-muc/cong-nghe"
                className="text-xs font-bold text-cyan-400 hover:text-cyan-300 hover:underline"
              >
                Tất cả chuyên mục →
              </a>
            </div>

            <div className="bento-grid-363 items-stretch">
              {/* Column 1: Công Nghệ & AI Frontier */}
              <div className="bento-col-4 spotlight-card bg-slate-900/95 border border-cyan-500/30 p-5 rounded-3xl shadow-xl flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between pb-3 mb-4 border-b border-white/10">
                    <span className="text-xs font-mono font-bold uppercase tracking-wider text-cyan-400 flex items-center gap-1.5">
                      <span>🤖</span> Công nghệ & AI
                    </span>
                    <a href="/chuyen-muc/cong-nghe" className="text-[11px] font-bold text-slate-400 hover:text-cyan-300">
                      Xem thêm →
                    </a>
                  </div>

                  <ScienceDataBox
                    label="Đột phá Lượng tử 2026"
                    metric="1,000,000"
                    unit="Qubits logic"
                    description="Kiến trúc bẫy ion thế hệ mới đạt ngưỡng chịu lỗi thực nghiệm, mở ra kỷ nguyên điện toán tối ưu."
                    className="mb-4 !p-4 border-cyan-500/30"
                  />

                  <div className="space-y-3">
                    {techArticles.slice(0, 3).map((art) => (
                      <div key={art.id} className="group border-b border-white/5 pb-2.5 last:border-b-0">
                        <a
                          href={`/bai-viet/${art.slug || art.id}`}
                          className="text-xs font-bold text-slate-200 group-hover:text-cyan-300 line-clamp-2 transition-colors"
                        >
                          {cleanText(art.title)}
                        </a>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Column 2: Góc Tối & Hồ Sơ Điều Tra */}
              <div className="bento-col-4 spotlight-card bg-slate-900/95 border border-purple-500/30 p-5 rounded-3xl shadow-xl flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between pb-3 mb-4 border-b border-white/10">
                    <span className="text-xs font-mono font-bold uppercase tracking-wider text-purple-400 flex items-center gap-1.5">
                      <span>🌌</span> Góc Tối & Kỳ Án
                    </span>
                    <a href="/chuyen-muc/goc-toi" className="text-[11px] font-bold text-slate-400 hover:text-purple-300">
                      Xem thêm →
                    </a>
                  </div>

                  <div className="rounded-2xl p-4 bg-purple-950/50 border border-purple-500/30 mb-4">
                    <div className="text-[11px] text-purple-300 font-bold uppercase tracking-widest mb-1">
                      Hồ Sơ Tuyệt Mật
                    </div>
                    <p className="text-xs text-slate-300 leading-relaxed font-normal">
                      Phóng sự điều tra độc quyền, tội phạm mạng tinh vi, giải mã các hồ sơ đại án và ký sự tư liệu có xác thực.
                    </p>
                  </div>

                  <div className="space-y-3">
                    {darkArticles.length > 0 ? (
                      darkArticles.slice(0, 3).map((art) => (
                        <div key={art.id} className="group border-b border-white/5 pb-2.5 last:border-b-0">
                          <a
                            href={`/bai-viet/${art.slug || art.id}`}
                            className="text-xs font-bold text-slate-200 group-hover:text-purple-300 line-clamp-2 transition-colors"
                          >
                            {cleanText(art.title)}
                          </a>
                        </div>
                      ))
                    ) : (
                      <p className="text-xs text-slate-400 py-3 text-center">
                        Đang nạp các hồ sơ điều tra mới nhất…
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* Column 3: Kinh Doanh & Thị Trường */}
              <div className="bento-col-4 spotlight-card bg-slate-900/95 border border-emerald-500/30 p-5 rounded-3xl shadow-xl flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between pb-3 mb-4 border-b border-white/10">
                    <span className="text-xs font-mono font-bold uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
                      <span>📈</span> Kinh Doanh & Thị Trường
                    </span>
                    <a href="/chuyen-muc/kinh-doanh" className="text-[11px] font-bold text-slate-400 hover:text-emerald-300">
                      Xem thêm →
                    </a>
                  </div>

                  <div className="rounded-2xl p-4 bg-emerald-950/40 border border-emerald-500/30 mb-4">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-[11px] text-emerald-300 font-bold uppercase tracking-widest">
                        Nhịp Đập Kinh Tế
                      </span>
                      
                    </div>
                    <p className="text-xs text-slate-300 leading-relaxed font-normal">
                      Dòng tiền khối ngoại luân chuyển mạnh vào nhóm bán dẫn, hạ tầng số và năng lượng tái tạo chu kỳ mới.
                    </p>
                  </div>

                  <div className="space-y-3">
                    {bizArticles.slice(0, 3).map((art) => (
                      <div key={art.id} className="group border-b border-white/5 pb-2.5 last:border-b-0">
                        <a
                          href={`/bai-viet/${art.slug || art.id}`}
                          className="text-xs font-bold text-slate-200 group-hover:text-emerald-300 line-clamp-2 transition-colors"
                        >
                          {cleanText(art.title)}
                        </a>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* ── 6. Featured Bento Strip: Tin Nổi Bật Tuyển Chọn (4 Cột) ── */}
          {featuredStrip.length > 0 && (
            <section className="mt-14 cv-auto" aria-label="Tin nổi bật">
              <div className="flex items-center justify-between mb-6 px-1">
                <div>
                  <h2 className="text-2xl font-black tracking-tight text-white">Tin nổi bật</h2>
                  <p className="text-xs text-slate-400 font-medium mt-0.5">
                    Tuyển chọn các sự kiện quan trọng và phân tích đa chiều trong ngày
                  </p>
                </div>
                <a href="/moi-nhat" className="text-xs font-bold text-cyan-400 hover:text-cyan-300 hover:underline">
                  Xem tất cả →
                </a>
              </div>
              <div className="bento-grid-363">
                {featuredStrip.map((article) => (
                  <div key={article.id} className="bento-col-3 p-0 border-none bg-transparent">
                    <FeaturedCard article={article} />
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* ── 7. Deep Catalog Stream with Infinite Load More (8 - 4 cols) ── */}
          <section className="mt-14 cv-auto" aria-label="Dòng thời sự trực tiếp">
            <div className="flex items-center justify-between mb-6 px-1">
              <div>
                <h2 className="text-2xl font-black tracking-tight text-white">Dòng thời sự trực tiếp</h2>
                <p className="text-xs text-slate-400 font-medium mt-0.5">
                  Luồng thông tin liên tục được cập nhật theo thời gian thực
                </p>
              </div>
              <span className="text-xs font-mono text-cyan-400 font-bold bg-cyan-950/70 border border-cyan-500/40 px-3 py-1 rounded-full">
                {articles.length} bài đã nạp
              </span>
            </div>

            <div className="bento-grid-363 items-start">
              {/* Main Stream (8 cols) */}
              <div className="bento-col-8 stream-main-card bg-slate-900/95 border border-white/10 p-6 rounded-3xl shadow-xl">
                {mainStream.length > 0 && (
                  <div className="divide-y divide-white/10">
                    {mainStream.map((article) => (
                      <CompactNewsCard key={article.id} article={article} />
                    ))}
                  </div>
                )}
                <HomeStreamClient
                  initialArticles={[]}
                  initialCursor={latestData.nextCursor}
                  hasInitialServerItems={mainStream.length > 0}
                />
              </div>

              {/* Discovery Sidebar (4 cols) */}
              <div className="bento-col-4 stream-side-card bg-slate-900/90 border border-white/10 text-white overflow-hidden p-6 rounded-3xl h-fit shadow-xl space-y-6">
                {/* Editorial Lineage Info */}
                <div>
                  <h3 className="text-sm font-bold uppercase tracking-wider mb-2 flex items-center gap-2 text-cyan-400">
                    <span aria-hidden="true">🛡️</span> Chuẩn mực biên tập
                  </h3>
                  <p className="text-slate-300 text-xs leading-relaxed font-normal">
                    Mọi bài viết xuất bản đều được tổng hợp đa nguồn, tự động kiểm chứng và truy nguyên nguồn gốc minh bạch với Fact-Check pipeline.
                  </p>
                </div>

                <hr className="border-white/10" />

                {/* Trending Topics */}
                <div>
                  <h3 className="text-xs font-mono font-bold uppercase tracking-widest text-slate-400 mb-3">
                    Chủ đề quan tâm
                  </h3>
                  <div className="flex flex-wrap gap-2">
                    {["#TríTuệNhânTạo", "#BánDẫn", "#Blockchain", "#GócTối", "#TàiChính", "#KhởiNghiệp", "#XeĐiện", "#NăngLượngXanh"].map((tag) => (
                      <span
                        key={tag}
                        className="px-3 py-1.5 bg-slate-800/90 hover:bg-cyan-950/80 transition-colors border border-slate-700/80 hover:border-cyan-500/50 rounded-full text-xs font-medium cursor-pointer text-slate-200 hover:text-cyan-300 shadow-sm"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                </div>


              </div>
            </div>
          </section>

        </div>
      </div>
    </>
  );
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    console.error("[PublicHomePage Error]", errorMsg);
    return (
      <div className="min-h-[420px] flex items-center justify-center p-6">
        <div className="max-w-lg w-full rounded-3xl border border-white/10 bg-slate-900/90 backdrop-blur-xl p-8 text-center shadow-2xl">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-cyan-500/10 border border-cyan-500/30 text-cyan-400 mb-5">
            <span className="text-2xl animate-spin">⟳</span>
          </div>
          <h2 className="text-2xl font-black text-white mb-2">Đang nạp dữ liệu MStudio Channel</h2>
          <p className="text-sm text-slate-300 mb-6 leading-relaxed">
            Hệ thống đang đồng bộ dữ liệu đa nguồn. Nhấn nút bên dưới để tải lại trang.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <a
              href="/"
              className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full font-bold text-sm bg-cyan-500 hover:bg-cyan-400 text-slate-950 transition-all shadow-lg shadow-cyan-500/25 cursor-pointer"
            >
              <span>Tải lại trang</span>
              <span>↻</span>
            </a>
            <a
              href="/dang-nong"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full font-semibold text-sm bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors"
            >
              <span>Xem Tin Đang Nóng</span>
              <span>→</span>
            </a>
          </div>
          <div className="mt-8 pt-6 border-t border-white/10 flex flex-wrap justify-center gap-2 text-xs">
            <a href="/cong-nghe" className="text-slate-400 hover:text-cyan-400">#CôngNghệ</a>
            <span className="text-slate-600">•</span>
            <a href="/ai-channel" className="text-slate-400 hover:text-cyan-400">#AIChannel</a>
            <span className="text-slate-600">•</span>
            <a href="/kinh-doanh" className="text-slate-400 hover:text-cyan-400">#KinhDoanh</a>
            <span className="text-slate-600">•</span>
            <a href="/the-gioi" className="text-slate-400 hover:text-cyan-400">#ThếGiới</a>
          </div>
        </div>
      </div>
    );
  }
}
