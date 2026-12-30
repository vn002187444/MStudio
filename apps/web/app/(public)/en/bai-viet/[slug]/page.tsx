import type { Metadata } from "next";
import { cache } from "react";
import { notFound } from "next/navigation";
import { fetchApi } from "../../../../../lib/api";
import { siteOrigin } from "../../../../../lib/seo";
import { getArticleImageUrl } from "../../../../../lib/format";
import { getCategoryLabel, UI_COPY } from "../../../../../lib/i18n";
import type { ArticleTranslationsMap } from "../../../../../lib/contracts";
import { cleanText } from "@mstudio/ui";

export const dynamic = "force-dynamic";

interface EnPublishedArticle {
  id: string;
  slug?: string;
  title: string;
  body: string;
  summary?: string;
  categorySlug?: string;
  heroImageUrl?: string;
  ogImageUrl?: string;
  metaTitle?: string;
  metaDescription?: string;
  updatedAt?: string;
  createdAt?: string;
  translations?: ArticleTranslationsMap;
  hasEn?: boolean;
  sources?: Array<{ name: string; originUrl: string }>;
}

const getCachedEnArticle = cache(async (slug: string): Promise<EnPublishedArticle | undefined> => {
  try {
    const res = await fetchApi(`/articles/${encodeURIComponent(slug)}`, {
      next: { revalidate: 60 },
    });
    if (!res.ok) return undefined;
    const data = (await res.json()) as { article?: EnPublishedArticle };
    return data.article;
  } catch {
    return undefined;
  }
});

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }> | { slug: string };
}): Promise<Metadata> {
  const { slug } = await Promise.resolve(params);
  const article = await getCachedEnArticle(slug);
  if (!article) {
    return { title: "Not Found | MStudio Channel", robots: { index: false, follow: false } };
  }

  const origin = siteOrigin();
  const canonicalSlug = article.slug || slug;
  const en = article.translations?.en;
  const hasEn = Boolean(article.hasEn || en?.title);
  const title = cleanText(en?.metaTitle || en?.title || article.title);
  const description = cleanText(
    en?.metaDescription || en?.summary || en?.excerpt || article.metaDescription || article.summary || title,
  ).slice(0, 200);
  const enUrl = `${origin}/en/bai-viet/${canonicalSlug}`;
  const viUrl = `${origin}/bai-viet/${canonicalSlug}`;
  const imageUrl = article.ogImageUrl || article.heroImageUrl || `${origin}/opengraph-image`;

  return {
    title: `${title} | MStudio`,
    description,
    robots: hasEn ? { index: true, follow: true } : { index: false, follow: true },
    alternates: {
      canonical: hasEn ? enUrl : viUrl,
      languages: {
        "vi-VN": viUrl,
        ...(hasEn ? { "en-US": enUrl } : {}),
        "x-default": viUrl,
      },
    },
    openGraph: {
      title,
      description,
      url: enUrl,
      locale: "en_US",
      type: "article",
      publishedTime: article.createdAt || article.updatedAt,
      modifiedTime: article.updatedAt || article.createdAt,
      images: imageUrl ? [{ url: imageUrl }] : undefined,
    },
  };
}

export default async function EnglishArticlePage({
  params,
}: {
  params: Promise<{ slug: string }> | { slug: string };
}) {
  const { slug } = await Promise.resolve(params);
  const article = await getCachedEnArticle(slug);
  if (!article) notFound();

  const canonicalSlug = article.slug || slug;
  const en = article.translations?.en;
  const hasEn = Boolean(article.hasEn || en?.title);
  const title = cleanText(en?.title || article.title);
  const summary = cleanText(en?.summary || en?.excerpt || article.summary || "");
  const bodySource = en?.contentMarkdown || en?.body || "";
  const paragraphs = bodySource
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  const takeaways = Array.isArray(en?.takeaways) ? en.takeaways.filter((t) => Boolean(t && t.trim())) : [];
  const faqs = Array.isArray(en?.faq) ? en.faq.filter((f) => Boolean(f?.question && f?.answer)) : [];
  const heroUrl = getArticleImageUrl(article, 1200);
  const dateLabel = (article.updatedAt || article.createdAt || "").slice(0, 10);

  return (
    <main
      id="main-content"
      lang="en"
      className="min-h-screen bg-[var(--surface-sunlit,#0b0f19)] [html.light_&]:bg-[#F8FAFC] text-slate-100 [html.light_&]:text-slate-900 pt-6 pb-24"
    >
      <div className="max-w-4xl mx-auto px-4">
        <nav aria-label="Breadcrumb" className="mb-5 flex items-center justify-between gap-3 text-xs font-mono">
          <div className="flex items-center gap-2 text-slate-400 [html.light_&]:text-slate-600">
            <a href="/en" className="hover:text-cyan-400 transition-colors">
              {UI_COPY.en.backHome}
            </a>
            <span aria-hidden="true">/</span>
            <span className="text-cyan-400 [html.light_&]:text-cyan-700 uppercase">
              {getCategoryLabel(article.categorySlug, "en")}
            </span>
          </div>
          <a
            href={`/bai-viet/${canonicalSlug}`}
            hrefLang="vi"
            className="rounded-full border border-white/20 [html.light_&]:border-slate-300 px-3 py-1 text-slate-200 [html.light_&]:text-slate-800 hover:bg-white/10 transition-colors shrink-0"
          >
            {UI_COPY.en.readInOther}
          </a>
        </nav>

        <article className="rounded-3xl border border-white/10 [html.light_&]:border-slate-200 bg-slate-900/50 [html.light_&]:bg-white p-6 md:p-8 shadow-2xl">
          <div className="flex flex-wrap items-center gap-3 text-xs font-mono text-slate-400 [html.light_&]:text-slate-500 mb-3">
            <span className="px-2.5 py-1 rounded-full bg-cyan-500/10 border border-cyan-400/30 text-cyan-300 [html.light_&]:text-cyan-800 font-semibold uppercase">
              {getCategoryLabel(article.categorySlug, "en")}
            </span>
            {dateLabel && <time dateTime={dateLabel}>{dateLabel}</time>}
          </div>

          <h1 className="text-2xl md:text-4xl font-bold leading-tight text-white [html.light_&]:text-slate-900 mb-4">
            {title}
          </h1>

          {summary && (
            <p className="text-base md:text-lg leading-relaxed text-slate-300 [html.light_&]:text-slate-700 mb-6 border-l-4 border-cyan-500 pl-4">
              {summary}
            </p>
          )}

          {heroUrl && (
            <figure className="mb-6 overflow-hidden rounded-2xl border border-white/10">
              <img src={heroUrl} alt={title} className="w-full h-auto max-h-[460px] object-cover" />
            </figure>
          )}

          {!hasEn ? (
            <div className="rounded-2xl border border-amber-400/30 bg-amber-500/10 [html.light_&]:bg-amber-50 p-5 text-sm text-amber-100 [html.light_&]:text-amber-950">
              <p className="mb-3">{UI_COPY.en.notTranslatedNotice}</p>
              <a
                href={`/bai-viet/${canonicalSlug}`}
                hrefLang="vi"
                className="inline-flex items-center font-semibold text-cyan-300 [html.light_&]:text-cyan-800 hover:underline"
              >
                {UI_COPY.en.readOriginalVi}
              </a>
            </div>
          ) : (
            <>
              {takeaways.length > 0 && (
                <section className="mb-6 rounded-2xl border border-cyan-400/25 bg-cyan-500/10 [html.light_&]:bg-cyan-50 p-5">
                  <h2 className="text-sm font-mono font-bold uppercase tracking-wider text-cyan-300 [html.light_&]:text-cyan-800 mb-3">
                    {UI_COPY.en.keyTakeaways}
                  </h2>
                  <ul className="space-y-2 text-sm text-slate-200 [html.light_&]:text-slate-800 list-disc pl-5">
                    {takeaways.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </section>
              )}

              <div className="space-y-4 text-base leading-relaxed text-slate-200 [html.light_&]:text-slate-800">
                {paragraphs.map((para, idx) => {
                  if (para.startsWith("### ")) {
                    return (
                      <h3 key={idx} className="text-lg font-bold text-white [html.light_&]:text-slate-900 pt-2">
                        {para.slice(4)}
                      </h3>
                    );
                  }
                  if (para.startsWith("## ")) {
                    return (
                      <h2 key={idx} className="text-xl font-bold text-white [html.light_&]:text-slate-900 pt-3">
                        {para.slice(3)}
                      </h2>
                    );
                  }
                  return <p key={idx}>{para}</p>;
                })}
              </div>

              {faqs.length > 0 && (
                <section className="mt-8 pt-6 border-t border-white/10 [html.light_&]:border-slate-200">
                  <h2 className="text-lg font-bold text-white [html.light_&]:text-slate-900 mb-4">
                    {UI_COPY.en.faqTitle}
                  </h2>
                  <div className="space-y-3">
                    {faqs.map((faq, idx) => (
                      <details
                        key={idx}
                        className="rounded-xl border border-white/10 [html.light_&]:border-slate-200 bg-white/5 [html.light_&]:bg-slate-50 p-4"
                      >
                        <summary className="cursor-pointer font-semibold text-white [html.light_&]:text-slate-900">
                          {faq.question}
                        </summary>
                        <p className="mt-2 text-sm text-slate-300 [html.light_&]:text-slate-700">{faq.answer}</p>
                      </details>
                    ))}
                  </div>
                </section>
              )}
            </>
          )}

          {article.sources && article.sources.length > 0 && (
            <section className="mt-8 pt-6 border-t border-white/10 [html.light_&]:border-slate-200">
              <h2 className="text-xs font-mono font-bold uppercase tracking-wider text-slate-400 mb-2">
                {UI_COPY.en.sourcesTitle}
              </h2>
              <ul className="space-y-1 text-sm">
                {article.sources.map((src, idx) => (
                  <li key={idx}>
                    <a
                      href={src.originUrl}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      className="text-cyan-400 [html.light_&]:text-cyan-700 hover:underline"
                    >
                      {src.name}
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </article>
      </div>
    </main>
  );
}
