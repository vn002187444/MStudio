import type { Metadata } from "next";
import { cache } from "react";
import { notFound, redirect, RedirectType } from "next/navigation";
import { fetchApi } from "../../../../lib/api";
import { newsArticleJsonLd, siteOrigin } from "../../../../lib/seo";
import { ArticleHero } from "../../../../components/article/article-hero";
import { CATEGORY_FALLBACK_IMAGES, getArticleImageUrl } from "../../../../lib/format";
import { cleanText, normalizeMarkdownBody, BentoGrid, BentoCard, AmbientGlow } from "@mstudio/ui";
import {
  extractHeadings,
  slugifyHeading,
} from "../../../../components/article/toc-utils";
import { TableOfContents } from "../../../../components/article/table-of-contents";
import { SourceBlock } from "../../../../components/article/source-block";
import { ArticleShareBar } from "../../../../components/article/article-share-bar";
import { BlocksRenderer, headingsFromBlocks } from "../../../../components/article/blocks-renderer";
import RichHtmlArticleView from "../../../../components/article/RichHtmlArticleView";
import { parseArticleBlocksBody, type ArticleBlock, type ArticleTranslationsMap } from "../../../../lib/contracts";
import { rewriteInternalMediaUrls, toSameOriginMediaUrl } from "../../../../lib/media-proxy";

export const dynamic = "force-dynamic";

interface PreRenderedArticle {
  cleanedTitle: string;
  cleanedSummary: string;
  summaryHtml: string;
  cleanBody: string;
  isRichHtml: boolean;
  headings: Array<{ id: string; text: string; level: 2 | 3 }>;
  bodyHtml: string;
  related: Array<{ id: string; slug: string; title: string; reason: string }>;
}

interface PublishedArticle {
  id: string;
  storyId: string;
  status: string;
  title: string;
  body: string;
  summary?: string;
  slug?: string;
  categorySlug?: string;
  heroImageUrl?: string;
  videoUrl?: string;
  metaTitle?: string;
  metaDescription?: string;
  canonicalUrl?: string;
  ogImageUrl?: string;
  keywords?: string;
  isBreaking?: boolean;
  isTrending?: boolean;
  updatedAt?: string;
  createdAt?: string;
  renderMode?: string;
  rawHtmlUrl?: string;
  takeaways?: string[];
  faq?: Array<{ question: string; answer: string }>;
  sources?: Array<{
    name: string;
    originUrl: string;
    rightsStatus: string;
    role: string;
  }>;
  translations?: ArticleTranslationsMap;
  hasEn?: boolean;
  _rendered?: PreRenderedArticle;
}

const CATEGORY_NAMES: Record<string, string> = {
  "thoi-su": "Thời sự",
  "the-gioi": "Thế giới",
  "kinh-doanh": "Kinh doanh",
  "kinh-te": "Kinh tế",
  "cong-nghe": "Công nghệ",
  "khoa-hoc": "Khoa học",
  "giai-tri": "Giải trí",
  "the-thao": "Thể thao",
  "doi-song": "Đời sống",
  "suc-khoe": "Sức khỏe",
  xe: "Xe",
  "ai-channel": "AI Channel",
  "goc-toi": "Góc Tối",
  "blockchain": "Blockchain & Web3",
  "kham-pha": "Khám phá",
  "giao-duc": "Giáo dục",
};

function getCategoryColor(slug?: string) {
  switch (slug) {
    case "goc-toi":
      return { aura: "rgba(225, 29, 72, 0.25)", text: "text-rose-400 [html.light_&]:text-rose-700", border: "border-rose-500/30 [html.light_&]:border-rose-300" };
    case "blockchain":
      return { aura: "rgba(245, 158, 11, 0.25)", text: "text-amber-400 [html.light_&]:text-amber-700", border: "border-amber-500/30 [html.light_&]:border-amber-300" };
    case "cong-nghe":
    case "ai-channel":
      return { aura: "rgba(6, 182, 212, 0.2)", text: "text-cyan-400 [html.light_&]:text-cyan-700", border: "border-cyan-500/30 [html.light_&]:border-cyan-300" };
    case "kinh-doanh":
    case "kinh-te":
      return { aura: "rgba(16, 185, 129, 0.2)", text: "text-emerald-400 [html.light_&]:text-emerald-700", border: "border-emerald-500/30 [html.light_&]:border-emerald-300" };
    case "thoi-su":
    case "the-gioi":
      return { aura: "rgba(245, 158, 11, 0.2)", text: "text-amber-400 [html.light_&]:text-amber-700", border: "border-amber-500/30 [html.light_&]:border-amber-300" };
    case "khoa-hoc":
      return { aura: "rgba(99, 102, 241, 0.2)", text: "text-indigo-400 [html.light_&]:text-indigo-700", border: "border-indigo-500/30 [html.light_&]:border-indigo-300" };
    case "xe":
      return { aura: "rgba(239, 68, 68, 0.2)", text: "text-red-400 [html.light_&]:text-red-700", border: "border-red-500/30 [html.light_&]:border-red-300" };
    default:
      return { aura: "rgba(59, 130, 246, 0.2)", text: "text-blue-400 [html.light_&]:text-blue-700", border: "border-blue-500/30 [html.light_&]:border-blue-300" };
  }
}

function safeUrl(raw: string): string | undefined {
  if (raw.startsWith("/") && !raw.startsWith("//")) return raw;
  try {
    const url = new URL(raw);
    if (url.protocol === "http:" || url.protocol === "https:") {
      return url.toString();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function renderMarkdownLinks(text: string): string {
  const markdownLinkRegex = /\[([^\]]+)\]\(([^)]+)\)/g;
  return text.replace(markdownLinkRegex, (match, linkText, linkUrl) => {
    const url = safeUrl(linkUrl);
    if (!url) return match;
    const isExternal = url.startsWith("http://") || url.startsWith("https://");
    return `<a href="${url}" rel="noopener noreferrer nofollow" target="${isExternal ? "_blank" : "_self"}" class="text-blue-400 [html.light_&]:text-blue-600 hover:underline underline-offset-4">${linkText}</a>`;
  });
}

async function fetchArticle(slug: string): Promise<PublishedArticle | undefined> {
  const encoded = encodeURIComponent(slug);
  // Option B fast-path: single call to BKNS /articles/:slug/rendered (offloads regex/markdown/related CPU).
  try {
    const renderedRes = await fetchApi(`/articles/${encoded}/rendered`, { timeoutMs: 3500 });
    if (renderedRes.ok) {
      const payload = (await renderedRes.json()) as {
        article?: PublishedArticle;
        rendered?: PreRenderedArticle;
      };
      if (payload.article && payload.rendered) {
        return { ...payload.article, _rendered: payload.rendered };
      }
    }
  } catch {
    // Fall back to standard /articles/:slug below.
  }

  try {
    const response = await fetchApi(`/articles/${encoded}`);
    if (response.status === 404) return undefined;
    if (!response.ok) return undefined;
    const payload = (await response.json()) as { article: PublishedArticle };
    const article = payload.article;
    if (!article) return article;
    // W4-08 defense-in-depth: route any internal autoseo media URLs already
    // stored in the DB through the same-origin proxy before render/og:image.
    article.heroImageUrl = toSameOriginMediaUrl(article.heroImageUrl) ?? article.heroImageUrl;
    article.ogImageUrl = toSameOriginMediaUrl(article.ogImageUrl) ?? article.ogImageUrl;
    article.body = rewriteInternalMediaUrls(article.body ?? "");
    article.summary = rewriteInternalMediaUrls(article.summary ?? "");
    return article;
  } catch {
    return undefined;
  }
}

const getCachedArticle = cache(async (slug: string): Promise<PublishedArticle | undefined> => {
  return fetchArticle(slug);
});

type RelatedArticle = PublishedArticle & { reason: string };

const RELATED_ARTICLES_TTL_MS = 300000;
const relatedArticlesCache = new Map<string, { expiresAt: number; items: RelatedArticle[] }>();

async function fetchRelatedArticles(articleId: string, currentCategory?: string): Promise<RelatedArticle[]> {
  const key = currentCategory || "__all__";
  const now = Date.now();
  const cached = relatedArticlesCache.get(key);
  if (cached && cached.expiresAt > now) {
    return cached.items
      .filter((a) => a.id !== articleId)
      .slice(0, 3)
      .map((a) => ({ ...a, reason: "Tin liên quan" }));
  }
  if (cached) relatedArticlesCache.delete(key);

  try {
    const url = currentCategory
      ? `/articles?category=${encodeURIComponent(currentCategory)}&limit=4&fields=summary`
      : `/articles?limit=4&fields=summary`;
    const response = await fetchApi(url, { timeoutMs: 1200 }).catch(() => null);
    if (response && response.ok) {
      const data = (await response.json()) as { rows?: PublishedArticle[] };
      if (Array.isArray(data.rows)) {
        const items = data.rows.slice(0, 4).map((a) => ({ ...a, reason: "Tin liên quan" as const }));
        relatedArticlesCache.set(key, { expiresAt: now + RELATED_ARTICLES_TTL_MS, items });
        if (relatedArticlesCache.size > 30) {
          const oldestKey = relatedArticlesCache.keys().next().value;
          if (oldestKey) relatedArticlesCache.delete(oldestKey);
        }
        return items
          .filter((a) => a.id !== articleId)
          .slice(0, 3)
          .map((a) => ({ ...a, reason: "Tin liên quan" }));
      }
    }
    return [];
  } catch {
    return [];
  }
}

function cleanMetaDescription(raw?: string): string {
  if (!raw) return "";
  return cleanText(raw)
    .replace(/\\r\\n/g, " ")
    .replace(/\\n/g, " ")
    .replace(/\r?\n/g, " ")
    .replace(/#{1,6}\s+/g, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function resolveCanonicalUrl(origin: string, article: PublishedArticle, slug: string): string {
  const fallback = `${origin}/bai-viet/${article.slug || slug}`;
  if (!article.canonicalUrl) return fallback;
  try {
    const parsed = new URL(article.canonicalUrl, origin);
    const originUrl = new URL(origin);
    if (parsed.hostname === originUrl.hostname && parsed.pathname.startsWith("/bai-viet/")) {
      return `${origin}${parsed.pathname.replace(/\/+$/, "")}`;
    }
  } catch {
    // Ignore malformed canonicalUrl
  }
  return fallback;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }> | { slug: string };
}): Promise<Metadata> {
  const { slug } = await Promise.resolve(params);
  const article = await getCachedArticle(slug);
  if (!article) {
    return { title: "Không tìm thấy | MStudio Channel", robots: { index: false, follow: false } };
  }

  const origin = siteOrigin();
  const decodeBasicEntities = (input: string) =>
    input
      .replace(/&#x27;|&#39;|&apos;/gi, "'")
      .replace(/&quot;/gi, '"')
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .trim();
  const cleanedArticleTitle = stripForeignArtifacts(decodeBasicEntities(cleanText(article.title)));
  const rawMetaTitle = stripForeignArtifacts(decodeBasicEntities(cleanText(article.metaTitle || "")));
  const preferredTitle = rawMetaTitle || cleanedArticleTitle;
  const title =
    preferredTitle.length > 68
      ? `${preferredTitle.slice(0, 65).replace(/\s+\S*$/, "").trim()}…`
      : preferredTitle.length <= 50
        ? `${preferredTitle} | MStudio`
        : preferredTitle;
  const description = stripForeignArtifacts(
    stripAiMetaChatter(cleanMetaDescription(article.metaDescription || article.summary || cleanedArticleTitle))
  ).slice(0, 200);
  const canonical = resolveCanonicalUrl(origin, article, slug);
  const imageUrl = article.ogImageUrl || article.heroImageUrl || `${origin}/opengraph-image`;

  return {
    title,
    description,
    alternates: {
      canonical,
      ...(article.hasEn || article.translations?.en
        ? {
            languages: {
              "vi-VN": canonical,
              "en-US": `${origin}/en/bai-viet/${article.slug || slug}`,
              "x-default": canonical,
            },
          }
        : {}),
    },
    openGraph: {
      title,
      description,
      url: canonical,
      type: "article",
      publishedTime: article.createdAt || article.updatedAt,
      modifiedTime: article.updatedAt || article.createdAt,
      images: imageUrl ? [{ url: imageUrl }] : undefined,
    },
    twitter: {
      card: imageUrl ? "summary_large_image" : "summary",
      title,
      description,
      images: imageUrl ? [imageUrl] : undefined,
    },
  };
}

const FOREIGN_ARTIFACT_REGEX = /[\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF\u0400-\u04FF\u0600-\u06FF\uFFFD]+/g;
const HAS_FOREIGN_ARTIFACT_REGEX = /[\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF\u0400-\u04FF\u0600-\u06FF\uFFFD]/;

function stripForeignArtifacts(raw?: string): string {
  if (!raw) return "";
  if (!HAS_FOREIGN_ARTIFACT_REGEX.test(raw)) return raw;
  return raw
    .replace(/([\p{L}\p{N}])[\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF\u0400-\u04FF\u0600-\u06FF\uFFFD]+([\p{L}\p{N}])/gu, "$1 $2")
    .replace(FOREIGN_ARTIFACT_REGEX, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .trim();
}

const AI_META_CHATTER_LINE_PATTERNS: RegExp[] = [
  /^(?:lưu ý|ghi chú|chú thích)?\s*[:\-–]?\s*(?:đây là|dưới đây là|trên đây là)\s+(?:một\s+)?(?:phiên bản|bản|bài viết|bản dịch|nội dung|bản tóm tắt)?\s*(?:markdown|html|json|bài báo|bài viết)?\s*(?:theo yêu cầu|đã được (?:biên tập|viết lại|dịch|chuẩn hóa|hoàn thiện|tối ưu)|bao gồm tiêu đề|dành cho bạn|hoàn chỉnh theo chuẩn)/iu,
  /^(?:meta\s*description|mô tả meta|seo\s*meta)\s*(?:rõ ý chính|của bài viết|đã được cung cấp|gợi ý)?\s*(?:[:\-–]|đã được|rõ ý chính)/iu,
  /^(?:hy vọng|mong rằng)\s+(?:bài viết|bản dịch|nội dung|thông tin)\s+(?:này\s+)?(?:sẽ\s+)?(?:hữu ích|đáp ứng|giúp ích|phù hợp)/iu,
  /^(?:nếu bạn cần|nếu muốn|vui lòng cho tôi biết nếu bạn muốn)\s+(?:tôi\s+)?(?:chỉnh sửa|bổ sung|viết lại|thay đổi|mở rộng|dịch thêm)/iu,
  /^(?:tôi đã|mình đã)\s+(?:hoàn thành|viết lại|dịch|biên tập|tạo|chuyển đổi)\s+(?:bài viết|bản dịch|nội dung|phiên bản markdown)/iu,
  /^(?:here(?:'s| is)|below is)\s+(?:the\s+|a\s+)?(?:requested\s+|rewritten\s+|translated\s+)?(?:markdown|html|json|article|version|summary)\b/i,
  /^(?:note|disclaimer)\s*:\s*(?:this is|i have|the above is)\s+(?:a\s+)?(?:markdown|translated|rewritten|ai-generated)/i,
  /^(?:i hope this|let me know if you(?:'d| would) like|feel free to ask if you need)\b/i,
];

const AI_META_CHATTER_INLINE_TAIL_REGEX = /(?:\s+|\n+)(?:(?:Đây là|Dưới đây là|Trên đây là)\s+(?:một\s+)?phiên bản Markdown theo yêu cầu[\s\S]*$|Meta\s*description\s+rõ ý chính của bài viết[\s\S]*$|Hy vọng bài viết này\s+(?:sẽ\s+)?hữu ích[\s\S]*$|Nếu bạn cần tôi chỉnh sửa thêm[\s\S]*$)/iu;

function stripAiMetaChatter(raw?: string): string {
  if (!raw) return "";
  const paragraphs = raw.replace(/\r\n/g, "\n").split(/\n{2,}/);
  const cleaned: string[] = [];
  for (let idx = 0; idx < paragraphs.length; idx += 1) {
    const para = paragraphs[idx] ?? "";
    const trimmed = para.trim();
    if (!trimmed) continue;
    if (!(idx < 2 || idx >= paragraphs.length - 2)) {
      cleaned.push(trimmed);
      continue;
    }
    const probe = trimmed.replace(/^[>*_\s~`]+/, "").replace(/[*_~`]+$/, "").trim();
    if (probe.length <= 650 && AI_META_CHATTER_LINE_PATTERNS.some((re) => re.test(probe))) {
      continue;
    }
    const withoutTail = trimmed.replace(AI_META_CHATTER_INLINE_TAIL_REGEX, "").trim();
    if (withoutTail) cleaned.push(withoutTail);
  }
  return cleaned.join("\n\n");
}

function normalizeArticleText(raw?: string, articleTitle?: string): string {
  if (!raw) return "";
  let text = normalizeMarkdownBody(raw, articleTitle);
  if (!text) return "";

  // Loại bỏ ký tự Hán/Nhật/Hàn/Ả Rập/U+FFFD lạc từ các bài cũ (giữ khoảng trắng giữa 2 từ)
  if (HAS_FOREIGN_ARTIFACT_REGEX.test(text)) {
    text = text
      .replace(/([\p{L}\p{N}])[\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF\u0400-\u04FF\u0600-\u06FF\uFFFD]+([\p{L}\p{N}])/gu, "$1 $2")
      .replace(FOREIGN_ARTIFACT_REGEX, "");
  }
  // Tách heading ## nội dòng thành block riêng và gộp ký hiệu heading bị lặp (vd: "### ### 1." -> "### 1.")
  text = text.replace(/([^\n#])\s+(#{2,4}\s+)/g, "$1\n\n$2");
  text = text.replace(/([^\n])\n(#{2,4}\s+[^\n]+)/g, "$1\n\n$2");
  text = text.replace(/(#{2,4}\s+[^\n]+)\n([^\n])/g, "$1\n\n$2");
  text = text.replace(/([^\n])\n([-*]\s+[^\n]+)/g, "$1\n\n$2");
  text = text.replace(/^(#{2,4})\s+(?:#{1,4}\s+)+/gm, "$1 ");
  text = stripAiMetaChatter(text);
  return text;
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatInlineMarkdown(rawText: string): string {
  // H-05 Stored XSS Fix: escape raw HTML tags before markdown formatting
  const text = escapeHtml(rawText);
  if (!text.includes("[") && !text.includes("*") && !text.includes("`")) return text;
  const codeTokens: string[] = [];
  let out = text.includes("`")
    ? text.replace(/`([^`\n]+)`/g, (_m, code) => {
        const idx = codeTokens.length;
        const safeCode = code.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        codeTokens.push(
          `<code class="px-1.5 py-0.5 rounded bg-slate-800/80 [html.light_&]:bg-slate-200 text-cyan-300 [html.light_&]:text-cyan-800 font-mono text-[0.9em] border border-white/10 [html.light_&]:border-slate-300">${safeCode}</code>`
        );
        return `\uE000CODE_${idx}\uE001`;
      })
    : text;
  if (out.includes("[")) out = renderMarkdownLinks(out);
  if (out.includes("**")) {
    out = out.replace(/\*\*([^*]+)\*\*/g, "<strong class='font-bold text-slate-100 [html.light_&]:text-slate-900'>$1</strong>");
  }
  if (out.includes("*")) {
    out = out.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, "$1<em class='italic text-slate-300 [html.light_&]:text-slate-700'>$2</em>");
  }
  if (codeTokens.length) {
    out = out.replace(/\uE000CODE_(\d+)\uE001/g, (_m, idx) => codeTokens[Number(idx)] ?? "");
  }
  return out;
}

function formatSummaryMarkdown(raw: string, articleTitle?: string): string {
  let text = formatInlineMarkdown(normalizeArticleText(raw, articleTitle));
  text = text.replace(/^####\s+(.+)$/gm, "<div class='text-xs md:text-sm font-bold text-blue-300 [html.light_&]:text-blue-900 mt-3 mb-1'>$1</div>");
  text = text.replace(/^###\s+(.+)$/gm, "<div class='text-sm md:text-base font-bold text-blue-300 [html.light_&]:text-blue-900 mt-4 mb-1.5'>$1</div>");
  text = text.replace(/^##\s+(.+)$/gm, "<div class='text-base md:text-lg font-bold text-blue-200 [html.light_&]:text-blue-950 mt-4 mb-2'>$1</div>");
  text = text.replace(/\n{2,}/g, "<div class='h-3.5'></div>");
  text = text.replace(/\n/g, "<br />");
  return text;
}

function BodyWithToc({ cleanBody, headings }: { cleanBody: string; headings: ReturnType<typeof extractHeadings> }) {
  const rawSections = cleanBody.split(/\n{2,}/);
  let headingCursor = 0;

  const contentElements = rawSections.map((section, secIdx) => {
    const trimmed = section.trim();
    if (!trimmed) return null;

    const headingMatch = /^(#{2,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const heading = level <= 3 ? headings[headingCursor] : undefined;
      if (level <= 3) headingCursor += 1;
      const headingId = heading?.id || slugifyHeading(headingMatch[2]) || `h-${secIdx}`;

      if (level === 4) {
        return (
          <h4
            id={headingId}
            key={`h4-${secIdx}`}
            className="text-base md:text-lg font-bold mt-6 mb-2 text-slate-100 [html.light_&]:text-slate-900 tracking-tight scroll-mt-24"
          >
            {headingMatch[2].trim()}
          </h4>
        );
      }
      return level === 3 ? (
        <h3
          id={headingId}
          key={`h3-${secIdx}`}
          className="text-lg md:text-xl font-bold mt-8 mb-3 text-white [html.light_&]:text-slate-900 tracking-tight scroll-mt-24"
        >
          {headingMatch[2].trim()}
        </h3>
      ) : (
        <h2
          id={headingId}
          key={`h2-${secIdx}`}
          className="text-xl md:text-2xl font-black mt-10 mb-4 pb-2 border-b border-white/10 [html.light_&]:border-slate-200 text-white [html.light_&]:text-slate-900 tracking-tight scroll-mt-24"
        >
          {headingMatch[2].trim()}
        </h2>
      );
    }

    const lines = trimmed.split("\n");
    const isBulletList = lines.every((line) => /^[-*]\s+/.test(line.trim()));
    if (isBulletList && lines.length > 0) {
      return (
        <ul key={`ul-${secIdx}`} className="my-4 pl-5 space-y-2 leading-relaxed text-slate-300 [html.light_&]:text-slate-700">
          {lines.map((l, lIdx) => {
            const itemText = l.trim().replace(/^[-*]\s+/, "");
            return (
              <li
                key={`li-${secIdx}-${lIdx}`}
                className="list-disc marker:text-cyan-400 [html.light_&]:marker:text-blue-600"
                dangerouslySetInnerHTML={{ __html: formatInlineMarkdown(itemText) }}
              />
            );
          })}
        </ul>
      );
    }

    const isOrderedList = lines.every((line) => /^\d+\.\s+/.test(line.trim()));
    if (isOrderedList && lines.length > 0) {
      return (
        <ol key={`ol-${secIdx}`} className="my-4 pl-5 space-y-2 leading-relaxed text-slate-300 [html.light_&]:text-slate-700 list-decimal">
          {lines.map((l, lIdx) => {
            const itemText = l.trim().replace(/^\d+\.\s+/, "");
            return (
              <li
                key={`oli-${secIdx}-${lIdx}`}
                className="marker:text-cyan-400 [html.light_&]:marker:text-blue-600"
                dangerouslySetInnerHTML={{ __html: formatInlineMarkdown(itemText) }}
              />
            );
          })}
        </ol>
      );
    }

    if (trimmed.startsWith(">")) {
      const quoteText = trimmed.replace(/^>\s*/gm, "");
      return (
        <blockquote
          key={`quote-${secIdx}`}
          className="my-6 rounded-r-2xl border-l-4 border-blue-500 bg-white/5 [html.light_&]:bg-blue-50/70 p-4 text-slate-300 [html.light_&]:text-slate-800 italic leading-relaxed backdrop-blur-sm"
          dangerouslySetInnerHTML={{ __html: formatInlineMarkdown(quoteText) }}
        />
      );
    }

    return (
      <p
        key={`p-${secIdx}`}
        className="my-5 text-base md:text-[17px] leading-relaxed text-slate-200 [html.light_&]:text-slate-800 tracking-normal font-normal"
        dangerouslySetInnerHTML={{
          __html: formatInlineMarkdown(trimmed.replace(/\n/g, "<br />")),
        }}
      />
    );
  });

  return (
    <section aria-labelledby="article-body-heading" className="article-body-content">
      <h2 id="article-body-heading" className="sr-only">
        Nội dung bài viết
      </h2>
      {contentElements}
    </section>
  );
}

function ArticleBody({
  cleanBody: initialCleanBody,
  blocks,
  headings,
  summary,
}: {
  cleanBody: string;
  blocks?: ArticleBlock[];
  headings: ReturnType<typeof extractHeadings>;
  summary?: string;
}) {
  let cleanBody = initialCleanBody;

  // Deduplication guard: Loại bỏ phần mở đầu trùng lặp với summary (kể cả bọc trong **)
  // để độc giả không bị đọc lặp lại nội dung đã có trong box Tóm tắt cốt lõi phía trên
  if (cleanBody && summary) {
    const trimmedSummary = cleanText(summary).trim();
    const unboldSummary = trimmedSummary.replace(/^\*\*([\s\S]+)\*\*$/, "$1").trim();

    if (cleanBody.startsWith(`**${unboldSummary}**`)) {
      cleanBody = cleanBody.slice(`**${unboldSummary}**`.length).trim();
    } else if (cleanBody.startsWith(unboldSummary)) {
      cleanBody = cleanBody.slice(unboldSummary.length).trim();
    } else if (cleanBody.startsWith(`**${trimmedSummary}**`)) {
      cleanBody = cleanBody.slice(`**${trimmedSummary}**`.length).trim();
    } else if (cleanBody.startsWith(trimmedSummary)) {
      cleanBody = cleanBody.slice(trimmedSummary.length).trim();
    }
  }

  if (!cleanBody) {
    return (
      <section aria-labelledby="article-body-heading" className="article-body-content my-6">
        <h2 id="article-body-heading" className="sr-only">
          Nội dung bài viết
        </h2>
        <div className="p-6 rounded-2xl bg-slate-800/50 [html.light_&]:bg-slate-50 border border-white/10 [html.light_&]:border-slate-200 text-slate-300 [html.light_&]:text-slate-700 text-base leading-relaxed">
          <p className="m-0 italic">Nội dung chi tiết của bài viết đang được đội ngũ biên tập cập nhật và hoàn thiện.</p>
        </div>
      </section>
    );
  }

  if (!blocks) return <BodyWithToc cleanBody={cleanBody} headings={headings} />;
  return (
    <section aria-labelledby="article-body-heading" className="article-body-content">
      <h2 id="article-body-heading" className="sr-only">
        Nội dung bài viết
      </h2>
      <BlocksRenderer blocks={blocks} />
    </section>
  );
}

function VideoEmbed({ url }: { url: string }) {
  let embedUrl = url;
  const youtubeMatch = url.match(/(?:youtu\.be\/|youtube\.com\/(?:embed\/|v\/|watch\?v=|watch\?.+&v=))([\w-]{11})/);
  if (youtubeMatch && youtubeMatch[1]) {
    embedUrl = `https://www.youtube-nocookie.com/embed/${youtubeMatch[1]}`;
  }

  return (
    <div className="relative pb-[56.25%] h-0 overflow-hidden rounded-2xl my-6 border border-white/10 shadow-xl">
      <iframe
        src={embedUrl}
        title="Video player"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
        allowFullScreen
        className="absolute top-0 left-0 w-full h-full border-0"
      />
    </div>
  );
}

export default async function ArticlePage({
  params,
}: {
  params: Promise<{ slug: string }> | { slug: string };
}) {
  const { slug } = await Promise.resolve(params);
  const article = await getCachedArticle(slug);
  if (!article) {
    notFound();
  }

  // Canonical Permanent Redirect: nếu truy cập qua ID hoặc slug cũ/alias khác article.slug chuẩn
  if (article.slug && slug !== article.slug) {
    redirect(`/bai-viet/${article.slug}`, RedirectType.replace);
  }

  const origin = siteOrigin();
  const pre = article._rendered;
  const cleanedTitle = pre ? pre.cleanedTitle : stripForeignArtifacts(cleanText(article.title));
  const cleanedSummary = pre
    ? (pre.cleanedSummary || undefined)
    : (article.summary ? normalizeArticleText(article.summary, cleanedTitle) : undefined);
  const canonicalUrl = resolveCanonicalUrl(origin, article, slug);
  const related = pre ? pre.related : await fetchRelatedArticles(article.id, article.categorySlug);
  const categoryName = (article.categorySlug && CATEGORY_NAMES[article.categorySlug]) || "Tin tức";
  const theme = getCategoryColor(article.categorySlug);

  // UAPP v2.1 RICH_HTML: magazine frame (iframe) + SSR summary/takeaways/FAQ/sources for crawlers
  const isRichHtml = pre ? pre.isRichHtml : (article.renderMode === "RICH_HTML" && Boolean(article.rawHtmlUrl));
  const cleanBody = pre ? pre.cleanBody : (isRichHtml ? "" : normalizeArticleText(article.body || "", cleanedTitle));
  let blocks: ArticleBlock[] | undefined = undefined;
  if (!pre && !isRichHtml && cleanBody) {
    try {
      blocks = parseArticleBlocksBody(cleanBody);
    } catch {
      blocks = undefined;
    }
  }
  const headings = pre
    ? pre.headings
    : (!isRichHtml
      ? (blocks ? headingsFromBlocks(blocks) : (cleanBody ? extractHeadings(cleanBody) : []))
      : []);
  const richHtmlSlug = article.slug || slug;
  const richHtmlTakeaways = (article.takeaways ?? []).filter((item) => Boolean(item && item.trim()));
  const richHtmlFaqs = (article.faq ?? []).filter((item) => Boolean(item?.question && item?.answer));
  const richHtmlSources = (article.sources ?? []).map((source) => ({
    title: source.name,
    url: source.originUrl,
  }));

  const formattedDate = (article.updatedAt || article.createdAt || new Date().toISOString()).slice(0, 10);

  // Structured data: BreadcrumbList + FAQPage (khi có FAQ) + SpeakableSpecification
  const breadcrumbItems: Array<{ "@type": "ListItem"; position: number; name: string; item: string }> = [
    { "@type": "ListItem", position: 1, name: "Trang chủ", item: `${origin}/` },
  ];
  if (article.categorySlug) {
    breadcrumbItems.push({
      "@type": "ListItem",
      position: breadcrumbItems.length + 1,
      name: categoryName,
      item: `${origin}/${article.categorySlug}`,
    });
  }
  breadcrumbItems.push({
    "@type": "ListItem",
    position: breadcrumbItems.length + 1,
    name: cleanedTitle,
    item: canonicalUrl,
  });

  const breadcrumbJsonLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: breadcrumbItems,
  };

  const faqJsonLd =
    richHtmlFaqs.length > 0
      ? {
          "@context": "https://schema.org",
          "@type": "FAQPage",
          mainEntity: richHtmlFaqs.map((faq) => ({
            "@type": "Question",
            name: faq.question,
            acceptedAnswer: { "@type": "Answer", text: faq.answer },
          })),
        }
      : undefined;

  const speakableJsonLd = {
    "@context": "https://schema.org",
    "@type": "SpeakableSpecification",
    cssSelector: ["#main-content"],
  };

  return (
    <main
      className="article-main relative min-h-screen bg-[var(--surface-sunlit,#0b0f19)] [html.light_&]:bg-[#F8FAFC] text-slate-100 [html.light_&]:text-slate-900 pt-6 pb-28 overflow-hidden"
      id="main-content"
    >
      {/* Category Ambient Glow */}
      <AmbientGlow color={theme.aura} size={500} className="-top-32 -left-24 pointer-events-none opacity-70" />
      <AmbientGlow color={theme.aura} size={380} className="top-1/2 -right-20 pointer-events-none opacity-40" />

      <div className="container-content max-w-[var(--container)] mx-auto px-4 relative z-10">
        <BentoGrid>
          {/* Main Reading Column (8 Columns) */}
          <BentoCard colSpan={8} className="p-0 border-none bg-transparent">
            <article className="rounded-3xl border border-white/10 bg-slate-900/50 [html.light_&]:bg-white/95 [html.light_&]:border-slate-200/80 [html.light_&]:shadow-xl p-6 md:p-8 backdrop-blur-2xl shadow-2xl">
              {/* Category, Badges, Date */}
              <div className="flex flex-wrap items-center gap-2.5 mb-4">
                {article.categorySlug ? (
                  <a
                    href={`/${article.categorySlug}`}
                    className={`text-xs font-mono font-bold uppercase tracking-wider px-3 py-1 rounded-full border ${theme.border} bg-white/5 [html.light_&]:bg-slate-100 ${theme.text} hover:bg-white/10 transition-colors`}
                  >
                    {categoryName}
                  </a>
                ) : (
                  <span className="text-xs font-mono uppercase tracking-wider text-slate-400 [html.light_&]:text-slate-600">
                    Tin tức
                  </span>
                )}

                {(article.hasEn || article.translations?.en) && (
                  <a
                    href={`/en/bai-viet/${article.slug || slug}`}
                    hrefLang="en"
                    className="text-xs font-mono font-semibold px-2.5 py-1 rounded-full border border-cyan-400/35 bg-cyan-500/10 text-cyan-300 [html.light_&]:text-cyan-800 [html.light_&]:bg-cyan-50 hover:bg-cyan-500/20 transition-colors"
                  >
                    Read in English
                  </a>
                )}

                {article.isBreaking && (
                  <span className="bg-rose-500/20 border border-rose-500/40 text-rose-300 [html.light_&]:bg-rose-50 [html.light_&]:text-rose-700 [html.light_&]:border-rose-300 px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider animate-pulse">
                    Tin nóng
                  </span>
                )}

                {article.isTrending && (
                  <span className="bg-amber-500/20 border border-amber-500/40 text-amber-300 [html.light_&]:bg-amber-50 [html.light_&]:text-amber-700 [html.light_&]:border-amber-300 px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider">
                    Thịnh hành
                  </span>
                )}

                <span className="text-xs text-slate-400 [html.light_&]:text-slate-500 ml-auto font-mono">
                  {formattedDate}
                  {article.sources && article.sources.length > 0 && ` · ${article.sources.length} nguồn`}
                </span>
              </div>

              {/* Title */}
              <h1 className="text-2xl md:text-4xl lg:text-[40px] font-black leading-tight text-white [html.light_&]:text-slate-900 mb-6 tracking-tight">
                {cleanedTitle}
              </h1>

              {/* Hero Media */}
              <div className="rounded-2xl overflow-hidden border border-white/10 [html.light_&]:border-slate-200 shadow-2xl mb-6">
                {article.videoUrl ? (
                  <VideoEmbed url={article.videoUrl} />
                ) : (
                  <ArticleHero
                    imageUrl={getArticleImageUrl(article, 1200)}
                    alt={cleanedTitle}
                    seed={article.slug || article.id}
                    priority={true}
                  />
                )}
              </div>

              {/* Fast Executive Summary Box */}
              {cleanedSummary && (
                <section
                  aria-labelledby="article-summary-heading"
                  className="article-summary rounded-2xl border border-blue-500/30 bg-blue-500/10 [html.light_&]:bg-blue-50/80 [html.light_&]:border-blue-200 p-5 my-6 backdrop-blur-md"
                >
                  <h2 id="article-summary-heading" className="text-xs font-mono uppercase tracking-wider font-bold text-blue-300 [html.light_&]:text-blue-900 mb-2 flex items-center gap-2">
                    <span aria-hidden="true" className="flex items-center justify-center">
                      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4 text-blue-400 [html.light_&]:text-blue-600">
                        <path fillRule="evenodd" d="M14.615 1.595a.75.75 0 01.359.852L12.982 9.75h7.268a.75.75 0 01.548 1.262l-10.5 11.25a.75.75 0 01-1.272-.71l1.992-7.302H3.75a.75.75 0 01-.548-1.262l10.5-11.25a.75.75 0 01.913-.143z" clipRule="evenodd" />
                      </svg>
                    </span>
                    Tóm tắt cốt lõi
                  </h2>
                  <div 
                    className="text-sm md:text-base text-white [html.light_&]:text-slate-900 leading-relaxed m-0 font-normal whitespace-pre-line prose prose-sm prose-invert [html.light_&]:prose-slate max-w-none"
                    dangerouslySetInnerHTML={{ __html: pre ? pre.summaryHtml : formatSummaryMarkdown(cleanedSummary, cleanedTitle) }} 
                  />
                </section>
              )}

              {/* Body */}
              {isRichHtml ? (
                <RichHtmlArticleView
                  slug={richHtmlSlug}
                  title={cleanedTitle}
                  rawHtmlProxyUrl={`/api/articles/${encodeURIComponent(richHtmlSlug)}/raw-html`}
                  keyTakeaways={richHtmlTakeaways}
                  faqs={richHtmlFaqs}
                  sources={richHtmlSources}
                />
              ) : pre?.bodyHtml ? (
                <section
                  aria-labelledby="article-body-heading"
                  className="article-body-content"
                  dangerouslySetInnerHTML={{ __html: `<h2 id="article-body-heading" class="sr-only">Nội dung bài viết</h2>${pre.bodyHtml}` }}
                />
              ) : (
                <ArticleBody cleanBody={cleanBody} blocks={blocks} headings={headings} summary={cleanedSummary} />
              )}

              {/* Sources (RICH_HTML renders its own sources footer inside RichHtmlArticleView) */}
              {!isRichHtml && (
                <div className="mt-8 pt-6 border-t border-white/10 [html.light_&]:border-slate-200">
                  <SourceBlock
                    sources={(article.sources ?? []).map((source) => ({
                      name: source.name,
                      originUrl: source.originUrl,
                      rightsStatus: source.rightsStatus,
                    }))}
                  />
                </div>
              )}

              {/* Back to Home Link */}
              <div className="mt-8 pt-4 border-t border-white/5 [html.light_&]:border-slate-200 flex items-center justify-between">
                <a
                  href="/"
                  className="text-xs font-semibold text-cyan-400 [html.light_&]:text-blue-600 hover:text-cyan-300 [html.light_&]:hover:text-blue-700 flex items-center gap-1.5 transition-colors"
                >
                  ← Quay lại trang chủ MStudio Channel
                </a>
              </div>
            </article>
          </BentoCard>

          {/* Sticky Sidebar Column (4 Columns) */}
          <BentoCard colSpan={4} className="p-0 border-none bg-transparent">
            <div className="flex flex-col gap-6 sticky top-24">
              {/* Table of Contents HUD */}
              <TableOfContents headings={headings} />

              {/* Social / Reading Utility Box */}
              <ArticleShareBar
                title={cleanedTitle}
                url={canonicalUrl}
              />

              {/* Recommendations */}
              {related.length > 0 && (
                <div className="rounded-3xl border border-white/10 bg-slate-900/90 [html.light_&]:bg-white/95 [html.light_&]:border-slate-200/80 [html.light_&]:shadow-lg p-5 backdrop-blur-xl shadow-xl">
                  <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-slate-300 [html.light_&]:text-slate-800 mb-3 border-b border-white/10 [html.light_&]:border-slate-200 pb-2">
                    Bài viết liên quan
                  </h3>
                  <div className="flex flex-col gap-3">
                    {related.map((item) => (
                      <a
                        key={item.id}
                        href={`/bai-viet/${item.slug || item.id}`}
                        className="group rounded-xl border border-slate-700/80 bg-slate-800/90 [html.light_&]:bg-slate-50 [html.light_&]:border-slate-200 [html.light_&]:hover:bg-slate-100 p-3 hover:bg-slate-750 hover:border-cyan-500/40 transition-all shadow-sm"
                      >
                        <span className="text-[10px] font-mono uppercase text-cyan-400 [html.light_&]:text-blue-600 block mb-1 font-bold">
                          {item.reason}
                        </span>
                        <h4 className="text-xs font-bold text-white [html.light_&]:text-slate-900 group-hover:text-cyan-200 [html.light_&]:group-hover:text-blue-600 line-clamp-2 leading-snug">
                          {stripForeignArtifacts(cleanText(item.title))}
                        </h4>
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </BentoCard>
        </BentoGrid>
      </div>

      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(
            newsArticleJsonLd(
              {
                title: cleanedTitle,
                summary: stripForeignArtifacts(
                  cleanMetaDescription(article.metaDescription || cleanedSummary || article.summary || cleanedTitle)
                ).slice(0, 200),
                publishedAt: article.createdAt || article.updatedAt || new Date().toISOString(),
                modifiedAt: article.updatedAt || article.createdAt || new Date().toISOString(),
                author: article.sources?.[0]?.name || "Ban Biên Tập MStudio",
                slug: article.slug || slug,
                mainImage: article.ogImageUrl || article.heroImageUrl || `${origin}/opengraph-image`,
              },
              origin
            )
          ).replace(/</g, "\\u003c"),
        }}
      />

      {/* BreadcrumbList JSON-LD */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(breadcrumbJsonLd).replace(/</g, "\\u003c"),
        }}
      />

      {/* FAQPage JSON-LD (chỉ khi bài có FAQ) */}
      {faqJsonLd && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify(faqJsonLd).replace(/</g, "\\u003c"),
          }}
        />
      )}

      {/* SpeakableSpecification JSON-LD — trỏ vào SSR summary/takeaways/FAQ, không trỏ iframe RICH_HTML */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(speakableJsonLd).replace(/</g, "\\u003c"),
        }}
      />
    </main>
  );
}
