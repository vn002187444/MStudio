import { cleanText, normalizeMarkdownBody } from "./markdown-clean.js";

const FOREIGN_ARTIFACT_REGEX =
  /[\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF\u0400-\u04FF\u0600-\u06FF\uFFFD]+/g;
const HAS_FOREIGN_ARTIFACT_REGEX =
  /[\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF\u0400-\u04FF\u0600-\u06FF\uFFFD]/;

const AI_META_CHATTER_LINE_PATTERNS = [
  /^(?:lưu ý|ghi chú|chú thích)?\s*[:\-–]?\s*(?:đây là|dưới đây là|trên đây là)\s+(?:một\s+)?(?:phiên bản|bản|bài viết|bản dịch|nội dung|bản tóm tắt)?\s*(?:markdown|html|json|bài báo|bài viết)?\s*(?:theo yêu cầu|đã được (?:biên tập|viết lại|dịch|chuẩn hóa|hoàn thiện|tối ưu)|bao gồm tiêu đề|dành cho bạn|hoàn chỉnh theo chuẩn)/iu,
  /^(?:meta\s*description|mô tả meta|seo\s*meta)\s*(?:rõ ý chính|của bài viết|đã được cung cấp|gợi ý)?\s*(?:[:\-–]|đã được|rõ ý chính)/iu,
  /^(?:hy vọng|mong rằng)\s+(?:bài viết|bản dịch|nội dung|thông tin)\s+(?:này\s+)?(?:sẽ\s+)?(?:hữu ích|đáp ứng|giúp ích|phù hợp)/iu,
  /^(?:nếu bạn cần|nếu muốn|vui lòng cho tôi biết nếu bạn muốn)\s+(?:tôi\s+)?(?:chỉnh sửa|bổ sung|viết lại|thay đổi|mở rộng|dịch thêm)/iu,
  /^(?:tôi đã|mình đã)\s+(?:hoàn thành|viết lại|dịch|biên tập|tạo|chuyển đổi)\s+(?:bài viết|bản dịch|nội dung|phiên bản markdown)/iu,
  /^(?:here(?:'s| is)|below is)\s+(?:the\s+|a\s+)?(?:requested\s+|rewritten\s+|translated\s+)?(?:markdown|html|json|article|version|summary)\b/i,
  /^(?:note|disclaimer)\s*:\s*(?:this is|i have|the above is)\s+(?:a\s+)?(?:markdown|translated|rewritten|ai-generated)/i,
  /^(?:i hope this|let me know if you(?:'d| would) like|feel free to ask if you need)\b/i,
];

const AI_META_CHATTER_INLINE_TAIL_REGEX =
  /(?:\s+|\n+)(?:(?:Đây là|Dưới đây là|Trên đây là)\s+(?:một\s+)?phiên bản Markdown theo yêu cầu[\s\S]*$|Meta\s*description\s+rõ ý chính của bài viết[\s\S]*$|Hy vọng bài viết này\s+(?:sẽ\s+)?hữu ích[\s\S]*$|Nếu bạn cần tôi chỉnh sửa thêm[\s\S]*$)/iu;

export function stripForeignArtifacts(raw) {
  if (!raw) return "";
  const s = String(raw);
  if (!HAS_FOREIGN_ARTIFACT_REGEX.test(s)) return s;
  return s
    .replace(
      /([\p{L}\p{N}])[\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF\u0400-\u04FF\u0600-\u06FF\uFFFD]+([\p{L}\p{N}])/gu,
      "$1 $2"
    )
    .replace(FOREIGN_ARTIFACT_REGEX, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .trim();
}

function stripAiMetaChatter(raw) {
  if (!raw) return "";
  const paragraphs = String(raw).replace(/\r\n/g, "\n").split(/\n{2,}/);
  const cleaned = [];
  for (let idx = 0; idx < paragraphs.length; idx += 1) {
    const trimmed = (paragraphs[idx] || "").trim();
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

function normalizeArticleText(raw, articleTitle) {
  if (!raw) return "";
  let text = normalizeMarkdownBody(raw, articleTitle);
  if (!text) return "";
  if (HAS_FOREIGN_ARTIFACT_REGEX.test(text)) {
    text = text
      .replace(
        /([\p{L}\p{N}])[\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF\u0400-\u04FF\u0600-\u06FF\uFFFD]+([\p{L}\p{N}])/gu,
        "$1 $2"
      )
      .replace(FOREIGN_ARTIFACT_REGEX, "");
  }
  text = text.replace(/([^\n#])\s+(#{2,4}\s+)/g, "$1\n\n$2");
  text = text.replace(/([^\n])\n(#{2,4}\s+[^\n]+)/g, "$1\n\n$2");
  text = text.replace(/(#{2,4}\s+[^\n]+)\n([^\n])/g, "$1\n\n$2");
  text = text.replace(/([^\n])\n([-*]\s+[^\n]+)/g, "$1\n\n$2");
  text = text.replace(/^(#{2,4})\s+(?:#{1,4}\s+)+/gm, "$1 ");
  return stripAiMetaChatter(text);
}

function escapeHtml(input) {
  return String(input || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeUrl(raw) {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return trimmed;
  try {
    const u = new URL(trimmed);
    if (u.protocol === "http:" || u.protocol === "https:") return u.toString();
  } catch {
    return undefined;
  }
  return undefined;
}

function renderMarkdownLinks(text) {
  return text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (match, linkText, linkUrl) => {
    const url = safeUrl(linkUrl);
    if (!url) return match;
    const isExternal = url.startsWith("http://") || url.startsWith("https://");
    return `<a href="${url}" rel="noopener noreferrer nofollow" target="${isExternal ? "_blank" : "_self"}" class="text-blue-400 [html.light_&]:text-blue-600 hover:underline underline-offset-4">${linkText}</a>`;
  });
}

function formatInlineMarkdown(rawText) {
  const text = escapeHtml(rawText);
  if (!text.includes("[") && !text.includes("*") && !text.includes("`")) return text;
  const codeTokens = [];
  let out = text.includes("`")
    ? text.replace(/`([^`\n]+)`/g, (_m, code) => {
        const idx = codeTokens.length;
        codeTokens.push(
          `<code class="px-1.5 py-0.5 rounded bg-slate-800/80 [html.light_&]:bg-slate-200 text-cyan-300 [html.light_&]:text-cyan-800 font-mono text-[0.9em] border border-white/10 [html.light_&]:border-slate-300">${code}</code>`
        );
        return `\uE000CODE_${idx}\uE001`;
      })
    : text;
  if (out.includes("[")) out = renderMarkdownLinks(out);
  if (out.includes("**")) {
    out = out.replace(
      /\*\*([^*]+)\*\*/g,
      "<strong class='font-bold text-slate-100 [html.light_&]:text-slate-900'>$1</strong>"
    );
  }
  if (out.includes("*")) {
    out = out.replace(
      /(^|[^*])\*([^*]+)\*(?!\*)/g,
      "$1<em class='italic text-slate-300 [html.light_&]:text-slate-700'>$2</em>"
    );
  }
  if (codeTokens.length) {
    out = out.replace(/\uE000CODE_(\d+)\uE001/g, (_m, idx) => codeTokens[Number(idx)] ?? "");
  }
  return out;
}

function slugifyHeading(text) {
  return String(text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

function formatSummaryMarkdown(raw, articleTitle) {
  let text = formatInlineMarkdown(normalizeArticleText(raw, articleTitle));
  text = text.replace(
    /^####\s+(.+)$/gm,
    "<div class='text-xs md:text-sm font-bold text-blue-300 [html.light_&]:text-blue-900 mt-3 mb-1'>$1</div>"
  );
  text = text.replace(
    /^###\s+(.+)$/gm,
    "<div class='text-sm md:text-base font-bold text-blue-300 [html.light_&]:text-blue-900 mt-4 mb-1.5'>$1</div>"
  );
  text = text.replace(
    /^##\s+(.+)$/gm,
    "<div class='text-base md:text-lg font-bold text-blue-200 [html.light_&]:text-blue-950 mt-4 mb-2'>$1</div>"
  );
  text = text.replace(/\n{2,}/g, "<div class='h-3.5'></div>");
  text = text.replace(/\n/g, "<br />");
  return text;
}

function deduplicateLeadingSummary(cleanBody, summary) {
  if (!cleanBody || !summary) return cleanBody;
  const trimmedSummary = cleanText(summary).trim();
  const unboldSummary = trimmedSummary.replace(/^\*\*([\s\S]+)\*\*$/, "$1").trim();
  if (cleanBody.startsWith(`**${unboldSummary}**`)) return cleanBody.slice(`**${unboldSummary}**`.length).trim();
  if (cleanBody.startsWith(unboldSummary)) return cleanBody.slice(unboldSummary.length).trim();
  if (cleanBody.startsWith(`**${trimmedSummary}**`)) return cleanBody.slice(`**${trimmedSummary}**`.length).trim();
  if (cleanBody.startsWith(trimmedSummary)) return cleanBody.slice(trimmedSummary.length).trim();
  return cleanBody;
}

function rewriteInternalMedia(raw) {
  if (typeof raw !== "string" || !raw.toLowerCase().includes("autoseo.minds.io.vn")) return raw;
  return raw.replace(
    /https?:\/\/autoseo\.minds\.io\.vn[^\s"'<>()\\\]]*/gi,
    (match) => {
      const clean = match.replace(/&(?:amp|#38);?$/i, "&").replace(/[.,;:!?]+$/, "");
      const trailing = match.slice(clean.length);
      return `https://mstudio.minds.io.vn/api/media?u=${encodeURIComponent(clean)}${trailing}`;
    }
  );
}

/**
 * Pre-renders an article on BKNS (Node 24, no 10ms Worker CPU cap) so the
 * Cloudflare Worker frontend can render the article with 1 fetch and minimal CPU.
 */
export function buildRenderedArticlePayload(article, relatedRows = []) {
  const safeArticle = {
    ...article,
    heroImageUrl: article.heroImageUrl ? rewriteInternalMedia(article.heroImageUrl) : article.heroImageUrl,
    ogImageUrl: article.ogImageUrl ? rewriteInternalMedia(article.ogImageUrl) : article.ogImageUrl,
    body: rewriteInternalMedia(article.body || ""),
    summary: rewriteInternalMedia(article.summary || ""),
  };

  const cleanedTitle = stripForeignArtifacts(cleanText(safeArticle.title));
  const cleanedSummary = safeArticle.summary ? normalizeArticleText(safeArticle.summary, cleanedTitle) : "";
  const summaryHtml = cleanedSummary ? formatSummaryMarkdown(cleanedSummary, cleanedTitle) : "";
  const isRichHtml = safeArticle.renderMode === "RICH_HTML" && Boolean(safeArticle.rawHtmlUrl);

  const headings = [];
  let cleanBody = "";
  let bodyHtml = "";

  if (!isRichHtml) {
    cleanBody = deduplicateLeadingSummary(normalizeArticleText(safeArticle.body || "", cleanedTitle), cleanedSummary);
    if (!cleanBody) {
      bodyHtml =
        '<div class="p-6 rounded-2xl bg-slate-800/50 [html.light_&]:bg-slate-50 border border-white/10 [html.light_&]:border-slate-200 text-slate-300 [html.light_&]:text-slate-700 text-base leading-relaxed"><p class="m-0 italic">Nội dung chi tiết của bài viết đang được đội ngũ biên tập cập nhật và hoàn thiện.</p></div>';
    } else {
      const sections = cleanBody.split(/\n{2,}/);
      const parts = [];
      for (let i = 0; i < sections.length; i++) {
        const trimmed = sections[i].trim();
        if (!trimmed) continue;

        const hm = /^(#{2,4})\s+(.+)$/.exec(trimmed);
        if (hm) {
          const level = hm[1].length;
          const text = hm[2].trim();
          const id = slugifyHeading(text) || `h-${i}`;
          if (level <= 3) headings.push({ id, text, level });
          const safeHeading = escapeHtml(text);
          if (level === 4) {
            parts.push(`<h4 id="${id}" class="text-base md:text-lg font-bold mt-6 mb-2 text-slate-100 [html.light_&]:text-slate-900 tracking-tight scroll-mt-24">${safeHeading}</h4>`);
          } else if (level === 3) {
            parts.push(`<h3 id="${id}" class="text-lg md:text-xl font-bold mt-8 mb-3 text-white [html.light_&]:text-slate-900 tracking-tight scroll-mt-24">${safeHeading}</h3>`);
          } else {
            parts.push(`<h2 id="${id}" class="text-xl md:text-2xl font-black mt-10 mb-4 pb-2 border-b border-white/10 [html.light_&]:border-slate-200 text-white [html.light_&]:text-slate-900 tracking-tight scroll-mt-24">${safeHeading}</h2>`);
          }
          continue;
        }

        const lines = trimmed.split("\n");
        if (lines.length > 0 && lines.every((l) => /^[-*]\s+/.test(l.trim()))) {
          const lis = lines
            .map((l) => `<li class="list-disc marker:text-cyan-400 [html.light_&]:marker:text-blue-600">${formatInlineMarkdown(l.trim().replace(/^[-*]\s+/, ""))}</li>`)
            .join("");
          parts.push(`<ul class="my-4 pl-5 space-y-2 leading-relaxed text-slate-300 [html.light_&]:text-slate-700">${lis}</ul>`);
          continue;
        }

        if (lines.length > 0 && lines.every((l) => /^\d+\.\s+/.test(l.trim()))) {
          const lis = lines
            .map((l) => `<li class="marker:text-cyan-400 [html.light_&]:marker:text-blue-600">${formatInlineMarkdown(l.trim().replace(/^\d+\.\s+/, ""))}</li>`)
            .join("");
          parts.push(`<ol class="my-4 pl-5 space-y-2 leading-relaxed text-slate-300 [html.light_&]:text-slate-700 list-decimal">${lis}</ol>`);
          continue;
        }

        if (trimmed.startsWith(">")) {
          const qt = trimmed.replace(/^>\s*/gm, "");
          parts.push(`<blockquote class="my-6 rounded-r-2xl border-l-4 border-blue-500 bg-white/5 [html.light_&]:bg-blue-50/70 p-4 text-slate-300 [html.light_&]:text-slate-800 italic leading-relaxed backdrop-blur-sm">${formatInlineMarkdown(qt)}</blockquote>`);
          continue;
        }

        parts.push(`<p class="my-5 text-base md:text-[17px] leading-relaxed text-slate-200 [html.light_&]:text-slate-800 tracking-normal font-normal">${formatInlineMarkdown(trimmed).replace(/\n/g, "<br />")}</p>`);
      }
      bodyHtml = parts.join("\n");
    }
  }

  const related = relatedRows
    .filter((r) => r && r.id !== safeArticle.id)
    .slice(0, 3)
    .map((r) => ({
      id: r.id,
      slug: r.slug || r.id,
      title: stripForeignArtifacts(cleanText(r.title || "")),
      reason: "Tin liên quan",
    }));

  return {
    article: safeArticle,
    rendered: {
      cleanedTitle,
      cleanedSummary,
      summaryHtml,
      cleanBody,
      isRichHtml,
      headings,
      bodyHtml,
      related,
    },
  };
}
