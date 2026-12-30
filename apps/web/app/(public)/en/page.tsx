import type { Metadata } from "next";
import { fetchApi } from "../../../lib/api";
import { siteOrigin } from "../../../lib/seo";
import { getArticleImageUrl } from "../../../lib/format";
import { getCategoryLabel, UI_COPY } from "../../../lib/i18n";
import type { PublishedArticleRecord } from "../../../lib/contracts";
import { cleanText } from "@mstudio/ui";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: UI_COPY.en.editionName,
  description: UI_COPY.en.editionSubtitle,
  alternates: {
    canonical: `${siteOrigin()}/en`,
    languages: {
      "vi-VN": siteOrigin(),
      "en-US": `${siteOrigin()}/en`,
      "x-default": siteOrigin(),
    },
  },
  openGraph: {
    title: UI_COPY.en.editionName,
    description: UI_COPY.en.editionSubtitle,
    url: `${siteOrigin()}/en`,
    locale: "en_US",
    type: "website",
  },
};

interface ArticlesApiResponse {
  rows?: PublishedArticleRecord[];
}

async function fetchEnglishArticles(): Promise<{ rows: PublishedArticleRecord[]; hasDedicatedEn: boolean }> {
  try {
    const enRes = await fetchApi("/articles?limit=24&hasEn=1", { next: { revalidate: 60 } });
    if (enRes.ok) {
      const data = (await enRes.json()) as ArticlesApiResponse;
      if (Array.isArray(data.rows) && data.rows.length > 0) {
        return { rows: data.rows, hasDedicatedEn: true };
      }
    }
  } catch {
    // Fall through to latest feed fallback
  }

  try {
    const fallbackRes = await fetchApi("/articles?limit=12", { next: { revalidate: 60 } });
    if (fallbackRes.ok) {
      const data = (await fallbackRes.json()) as ArticlesApiResponse;
      return { rows: Array.isArray(data.rows) ? data.rows : [], hasDedicatedEn: false };
    }
  } catch {
    // Ignore upstream failure and render empty state
  }
  return { rows: [], hasDedicatedEn: false };
}

export default async function EnglishEditionPage() {
  const { rows, hasDedicatedEn } = await fetchEnglishArticles();

  return (
    <main
      id="main-content"
      lang="en"
      className="min-h-screen bg-[var(--surface-sunlit,#0b0f19)] [html.light_&]:bg-[#F8FAFC] text-slate-100 [html.light_&]:text-slate-900 pt-8 pb-24"
    >
      <div className="max-w-[var(--container,1200px)] mx-auto px-4">
        <header className="mb-8 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between border-b border-white/10 [html.light_&]:border-slate-200 pb-6">
          <div>
            <p className="text-xs font-mono uppercase tracking-widest text-cyan-400 [html.light_&]:text-cyan-700 mb-2">
              MStudio Channel · International Desk
            </p>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white [html.light_&]:text-slate-900">
              {UI_COPY.en.editionName}
            </h1>
            <p className="mt-2 text-sm sm:text-base text-slate-300 [html.light_&]:text-slate-600 max-w-2xl">
              {UI_COPY.en.editionSubtitle}
            </p>
          </div>
          <a
            href="/"
            hrefLang="vi"
            className="inline-flex items-center justify-center rounded-full border border-white/20 [html.light_&]:border-slate-300 bg-white/5 [html.light_&]:bg-white px-4 py-2 text-xs font-semibold text-slate-200 [html.light_&]:text-slate-800 hover:bg-white/15 transition-colors self-start sm:self-auto shrink-0"
          >
            {UI_COPY.en.readInOther}
          </a>
        </header>

        {!hasDedicatedEn && rows.length > 0 && (
          <div className="mb-6 rounded-2xl border border-cyan-400/25 bg-cyan-500/10 [html.light_&]:bg-cyan-50 p-4 text-sm text-cyan-100 [html.light_&]:text-cyan-900">
            <strong className="font-semibold">{UI_COPY.en.emptyTitle}:</strong> {UI_COPY.en.emptyBody}
          </div>
        )}

        {rows.length === 0 ? (
          <div className="rounded-2xl border border-white/10 bg-slate-900/50 [html.light_&]:bg-white p-8 text-center">
            <h2 className="text-lg font-semibold mb-2">{UI_COPY.en.emptyTitle}</h2>
            <p className="text-sm text-slate-400 [html.light_&]:text-slate-600 mb-4">{UI_COPY.en.emptyBody}</p>
            <a
              href="/"
              hrefLang="vi"
              className="inline-flex items-center rounded-full bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-cyan-400 transition-colors"
            >
              {UI_COPY.en.allVietnamese}
            </a>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {rows.map((article) => {
              const en = article.translations?.en;
              const slug = article.slug || article.id;
              const hasEn = Boolean(article.hasEn || en?.title);
              const title = cleanText(en?.title || article.title);
              const summary = cleanText(en?.summary || en?.excerpt || article.summary || "");
              const href = hasEn ? `/en/bai-viet/${slug}` : `/bai-viet/${slug}`;
              const imgUrl = getArticleImageUrl(article, 800);
              const dateLabel = (article.updatedAt || article.createdAt || "").slice(0, 10);

              return (
                <article
                  key={article.id}
                  className="group rounded-2xl overflow-hidden border border-white/10 [html.light_&]:border-slate-200 bg-slate-900/60 [html.light_&]:bg-white flex flex-col transition-transform hover:-translate-y-0.5"
                >
                  <a href={href} className="block aspect-[16/9] overflow-hidden bg-slate-800">
                    <img
                      src={imgUrl}
                      alt={title}
                      loading="lazy"
                      className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                    />
                  </a>
                  <div className="p-5 flex-1 flex flex-col">
                    <div className="flex items-center justify-between gap-2 text-xs font-mono mb-2">
                      <span className="text-cyan-400 [html.light_&]:text-cyan-700 font-semibold uppercase tracking-wider">
                        {getCategoryLabel(article.categorySlug, "en")}
                      </span>
                      <span className="text-slate-400 [html.light_&]:text-slate-500">{dateLabel}</span>
                    </div>
                    <h2 className="text-base font-bold leading-snug mb-2 text-white [html.light_&]:text-slate-900 group-hover:text-cyan-300 [html.light_&]:group-hover:text-cyan-700 transition-colors">
                      <a href={href}>{title}</a>
                    </h2>
                    {summary && (
                      <p className="text-sm text-slate-300 [html.light_&]:text-slate-600 line-clamp-3 mt-auto">
                        {summary}
                      </p>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </main>
  );
}
