/**
 * MStudio Autonomous AI Newsroom Synthesizer
 * Synthesizes, translates, and rewrites incoming raw RSS items into high-standard Vietnamese news articles.
 * Enforces the MStudio Critical Language Rule: 100% fluent, professional Vietnamese journalistic standard.
 */

const VIETNAMESE_ACCENT_REGEX = /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i;
const FOREIGN_SCRIPT_ARTIFACT_REGEX = /[\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF\u0400-\u04FF\u0600-\u06FF\uFFFD]/g;

/**
 * Post-Generation Quality Gate: phát hiện lỗi lạc ký tự Hán/Nhật/Hàn/Ả Rập/Nga (thường gặp ở model nhỏ như qwen2.5:3b)
 * hoặc ký tự hỏng U+FFFD trước khi cho phép xuất bản tự động.
 */
export function validateVietnameseQuality(built) {
  const combined = `${built?.title || ""} ${built?.summary || ""} ${built?.body || ""}`;
  const foreignMatches = combined.match(FOREIGN_SCRIPT_ARTIFACT_REGEX) || [];
  if (foreignMatches.length > 0) {
    return {
      ok: false,
      reason: `foreign_script_artifacts(${foreignMatches.length}): ${foreignMatches.slice(0, 5).join(",")}`,
    };
  }
  if (!isVietnameseText(built?.title || "") || !isVietnameseText(built?.summary || "")) {
    return { ok: false, reason: "missing_vietnamese_diacritics" };
  }
  return { ok: true };
}

export function stripForeignScriptArtifacts(text) {
  if (!text) return "";
  return text.replace(FOREIGN_SCRIPT_ARTIFACT_REGEX, "").replace(/\s{2,}/g, " ").trim();
}

export function isVietnameseText(text) {
  if (!text) return false;
  const match = text.match(new RegExp(VIETNAMESE_ACCENT_REGEX, "gi"));
  return (match ? match.length : 0) >= 3;
}

/**
 * Fast Google Translate GTX Engine for accurate, natural Vietnamese conversion
 */
async function translateToVietnamese(text) {
  if (!text || !text.trim()) return text;
  if (isVietnameseText(text) && text.trim().length < 60) return text;

  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=vi&dt=t&q=${encodeURIComponent(text.trim())}`;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(10000)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data && Array.isArray(data[0])) {
      const translated = data[0].map((item) => (item ? item[0] : "")).join("");
      if (translated && translated.trim()) {
        return translated.trim();
      }
    }
  } catch (err) {
    console.warn(`[Synthesizer] Fast translation warning for "${text.slice(0, 30)}...": ${err.message}`);
  }
  return text;
}

const SYSTEM_PROMPT = `Bạn là Trợ lý Tổng biên tập & Cây bút Tin tức Chuyên sâu của Tòa soạn MStudio Channel (Việt Nam).
NHIỆM VỤ CỐT LÕI:
Dịch thuật, tổng hợp và viết lại bài viết được cung cấp thành một bài báo tiếng Việt hoàn chỉnh theo quy chuẩn báo chí MStudio.

QUY TẮC BẮT BUỘC:
1. NGÔN NGỮ: 100% tiếng Việt tự nhiên, chuẩn mực báo chí hiện đại.
2. SAPO (summary): Viết Sapo báo chí 2-4 câu hoàn chỉnh phản ánh đúng bản chất sự việc.
3. THÂN BÀI (body): Viết bài phân tích có cấu trúc rõ ràng với các tiêu đề mục H2 (## ...).
4. TIÊU ĐỀ (title): Viết tiêu đề báo chí tiếng Việt hấp dẫn, sắc bén, dịch chuẩn thuật ngữ quân sự/công nghệ/tài chính, không giật tít.
5. SẠCH KÝ TỰ: TUYỆT ĐỐI KHÔNG chèn bất kỳ ký tự chữ Hán (CJK), tiếng Nhật, tiếng Hàn, tiếng Ả Rập hay tiếng Nga nào vào bài tiếng Việt.
6. KHÔNG LỜI BÌNH TRỢ LÝ: TUYỆT ĐỐI KHÔNG chèn lời mở đầu, lời kết hay ghi chú meta của AI (như "Đây là một phiên bản Markdown theo yêu cầu...", "Meta description...", "Hy vọng bài viết này hữu ích...", "Dưới đây là bài viết...").

CHỈ TRẢ VỀ DUY NHẤT 1 ĐỐI TƯỢNG JSON HỢP LỆ (không kèm markdown code block \`\`\`json):
{
  "title": "Tiêu đề bài viết bằng tiếng Việt",
  "summary": "Đoạn Sapo tóm tắt 2-4 câu bằng tiếng Việt",
  "body": "Nội dung thân bài đầy đủ có cấu trúc ## H2 bằng tiếng Việt"
}`;

/**
 * Call Gemini API if GEMINI_API_KEY is available
 */
async function callOllama(ollamaUrl, model, prompt) {
  const baseUrl = ollamaUrl.replace(/\/+$/, "");
  const res = await fetch(`${baseUrl}/api/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(45000),
    body: JSON.stringify({
      model: model || "qwen2.5:3b",
      prompt: `${SYSTEM_PROMPT}\n\n${prompt}`,
      stream: false,
      format: "json",
      options: { temperature: 0.3 }
    })
  });
  if (!res.ok) {
    throw new Error(`Ollama HTTP ${res.status}: ${await res.text()}`);
  }
  const data = await res.json();
  const rawText = data.response;
  if (!rawText) throw new Error("Empty response from Ollama");
  const cleanJson = rawText.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  return JSON.parse(cleanJson);
}

async function callGemini(apiKey, prompt) {
  const url = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent";
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey
    },
    signal: AbortSignal.timeout(15000),
    body: JSON.stringify({
      contents: [
        {
          role: "user",
          parts: [{ text: `${SYSTEM_PROMPT}\n\n${prompt}` }]
        }
      ],
      generationConfig: {
        temperature: 0.3,
        responseMimeType: "application/json"
      }
    })
  });

  if (!res.ok) {
    throw new Error(`Gemini API HTTP ${res.status}: ${await res.text()}`);
  }

  const data = await res.json();
  const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) throw new Error("Empty response from Gemini API");
  const cleanJson = rawText.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  return JSON.parse(cleanJson);
}

function decodeHtmlEntities(str) {
  if (!str) return "";
  const map = {
    "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&#39;": "'",
    "&nbsp;": " ", "&mdash;": "—", "&ndash;": "–", "&hellip;": "…",
    "&#8216;": "'", "&#8217;": "'", "&#8220;": '"', "&#8221;": '"', "&#038;": "&"
  };
  const once = (s) =>
    s.replace(/&(?:[a-z\d]+|#\d+|#x[a-f\d]+);/gi, (ent) => {
      const lower = ent.toLowerCase();
      if (map[lower]) return map[lower];
      if (lower.startsWith("&#x")) {
        const c = parseInt(lower.slice(3, -1), 16);
        return !isNaN(c) && c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : ent;
      }
      if (lower.startsWith("&#")) {
        const c = parseInt(lower.slice(2, -1), 10);
        return !isNaN(c) && c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : ent;
      }
      return ent;
    });
  return once(once(str));
}

function sanitizePlainText(str) {
  if (!str) return "";
  const decoded = decodeHtmlEntities(str);
  const stripped = decoded
    .replace(/<[^>]*>?/g, " ")
    .replace(/https?:\/\/news\.google\.com\/rss\/articles\/\S+/gi, "");
  return decodeHtmlEntities(stripped).replace(/\s+/g, " ").trim();
}

function truncateCleanly(text, maxLen = 280) {
  if (!text) return "";
  const clean = text.trim();
  if (clean.length <= maxLen) return clean;
  const slice = clean.slice(0, maxLen);
  const lastSpace = slice.lastIndexOf(" ");
  const cut = lastSpace > 80 ? slice.slice(0, lastSpace) : slice;
  return cut.replace(/[,;:\-–—]+$/, "").trim() + "...";
}

function stripTrailingSource(title) {
  if (!title) return "";
  return title
    .replace(/^\[.*?\]\s*/, "")
    .replace(/\s+[-–|]\s+(?:AP News|Reuters|AFP|Bloomberg|BBC|CNN|CNBC|TechCrunch|The Verge|Yonhap|Korea Times|VnExpress|Tuổi Trẻ|Thanh Niên)$/i, "")
    .trim();
}

const AI_META_CHATTER_LINE_PATTERNS = [
  /^(?:lưu ý|ghi chú|chú thích)?\s*[:\-–]?\s*(?:đây là|dưới đây là|trên đây là)\s+(?:một\s+)?(?:phiên bản|bản|bài viết|bản dịch|nội dung|bản tóm tắt)?\s*(?:markdown|html|json|bài báo|bài viết)?\s*(?:theo yêu cầu|đã được (?:biên tập|viết lại|dịch|chuẩn hóa|hoàn thiện|tối ưu)|bao gồm tiêu đề|dành cho bạn|hoàn chỉnh theo chuẩn)/iu,
  /^(?:meta\s*description|mô tả meta|seo\s*meta)\s*(?:rõ ý chính|của bài viết|đã được cung cấp|gợi ý)?\s*(?:[:\-–]|đã được|rõ ý chính)/iu,
  /^(?:hy vọng|mong rằng)\s+(?:bài viết|bản dịch|nội dung|thông tin)\s+(?:này\s+)?(?:sẽ\s+)?(?:hữu ích|đáp ứng|giúp ích|phù hợp)/iu,
  /^(?:nếu bạn cần|nếu muốn|vui lòng cho tôi biết nếu bạn muốn)\s+(?:tôi\s+)?(?:chỉnh sửa|bổ sung|viết lại|thay đổi|mở rộng|dịch thêm)/iu,
  /^(?:tôi đã|mình đã)\s+(?:hoàn thành|viết lại|dịch|biên tập|tạo|chuyển đổi)\s+(?:bài viết|bản dịch|nội dung|phiên bản markdown)/iu,
  /^(?:here(?:'s| is)|below is)\s+(?:the\s+|a\s+)?(?:requested\s+|rewritten\s+|translated\s+)?(?:markdown|html|json|article|version|summary)\b/i,
  /^(?:note|disclaimer)\s*:\s*(?:this is|i have|the above is)\s+(?:a\s+)?(?:markdown|translated|rewritten|ai-generated)/i,
  /^(?:i hope this|let me know if you(?:'d| would) like|feel free to ask if you need)\b/i
];

const AI_META_CHATTER_INLINE_TAIL_REGEX = /(?:\s+|\n+)(?:(?:Đây là|Dưới đây là|Trên đây là)\s+(?:một\s+)?phiên bản Markdown theo yêu cầu[\s\S]*$|Meta\s*description\s+rõ ý chính của bài viết[\s\S]*$|Hy vọng bài viết này\s+(?:sẽ\s+)?hữu ích[\s\S]*$|Nếu bạn cần tôi chỉnh sửa thêm[\s\S]*$)/iu;

export function stripAiMetaChatter(raw) {
  if (!raw) return "";
  const paragraphs = String(raw).replace(/\r\n/g, "\n").split(/\n{2,}/);
  const cleaned = [];
  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;
    const probe = trimmed.replace(/^[>*_\s~`]+/, "").replace(/[*_~`]+$/, "").trim();
    if (probe.length <= 650 && AI_META_CHATTER_LINE_PATTERNS.some((re) => re.test(probe))) {
      continue;
    }
    const withoutTail = trimmed.replace(AI_META_CHATTER_INLINE_TAIL_REGEX, "").trim();
    if (withoutTail) cleaned.push(withoutTail);
  }
  return cleaned.join("\n\n");
}

/**
 * Build professional MStudio Journalistic Article from translated components
 */
function buildJournalisticArticle(titleVi, summaryVi, bodyVi, sourceName, sourceUrl) {
  const cleanTitle = stripTrailingSource(sanitizePlainText(titleVi));

  // Format executive Sapo without mid-word truncation or AI meta-chatter
  const cleanSummaryInput = stripAiMetaChatter(summaryVi || "") || cleanTitle;
  let sapo = truncateCleanly(sanitizePlainText(cleanSummaryInput), 280);
  if (sapo && !/[.!?…]$/.test(sapo)) {
    sapo += ".";
  }

  // Format body cleanly without robotic boilerplate, AI meta-chatter, or duplicate paragraphs
  const seenParas = new Set();
  let structuredBody = stripAiMetaChatter(bodyVi || "")
    .split(/\n{2,}/)
    .map((p) => {
      const trimmed = p.trim();
      if (/^#{2,3}\s+/.test(trimmed)) return trimmed;
      return sanitizePlainText(trimmed);
    })
    .filter((p) => {
      if (!p) return false;
      const norm = p.toLowerCase().replace(/\s+/g, " ");
      if (seenParas.has(norm)) return false;
      seenParas.add(norm);
      return true;
    })
    .join("\n\n");

  if (!structuredBody || structuredBody.length < 40) {
    structuredBody = sapo;
  }

  // Append lineage attribution
  const sourceLabel = sourceName || "Thông tấn Quốc tế";
  const sourceLink = sourceUrl ? ` ([Xem nguồn](${sourceUrl}))` : "";
  structuredBody += `\n\n---\n*Nguồn tin: ${sourceLabel}${sourceLink} • Biên tập bởi Ban Biên tập MStudio*`;

  return {
    title: cleanTitle,
    summary: sapo,
    body: structuredBody
  };
}

/**
 * Main synthesis pipeline entrypoint
 */
export async function synthesizeArticle(rawItem) {
  const sourceName = rawItem.sourceName || "MStudio Network";
  const sourceUrl = rawItem.url || rawItem.feedUrl || "";
  const rawTitle = sanitizePlainText(rawItem.title || "");
  const rawSummary = sanitizePlainText(rawItem.summary || rawTitle);
  const rawBody = (rawItem.body || rawSummary || rawTitle)
    .split(/\n+/)
    .map((p) => sanitizePlainText(p))
    .filter(Boolean)
    .join("\n\n");

  const inputPrompt = `DỮ LIỆU ĐẦU VÀO CẦN BIÊN TẬP:
- Tiêu đề gốc: ${rawTitle}
- Nguồn tin gốc: ${sourceName} (${sourceUrl})
- Tóm tắt gốc: ${rawSummary}
- Nội dung gốc: ${rawBody}

HÃY DỊCH VÀ VIẾT LẠI HOÀN CHỈNH THÀNH 100% TIẾNG VIỆT CHUẨN BÁO CHÍ:`;

  // 1. Prefer Ollama Local (AutoSEO Homelab cluster) to reduce Gemini quota dependency
  const ollamaUrl = (process.env.OLLAMA_URL || "").trim();
  const ollamaModel = (process.env.OLLAMA_MODEL || "qwen2.5:3b").trim();
  if (ollamaUrl) {
    try {
      const result = await callOllama(ollamaUrl, ollamaModel, inputPrompt);
      if (result && result.title && result.summary) {
        const built = buildJournalisticArticle(result.title, result.summary, result.body || result.summary, sourceName, sourceUrl);
        const qCheck = validateVietnameseQuality(built);
        if (qCheck.ok) {
          return { ...built, usedAi: true, provider: `ollama:${ollamaModel}` };
        }
        console.warn(`[Synthesizer] Ollama (${ollamaModel}) failed Quality Gate (${qCheck.reason}). Escalating to Gemini...`);
      }
    } catch (err) {
      console.warn(`[Synthesizer] Ollama (${ollamaModel}) failed: ${err.message}. Falling back to Gemini...`);
    }
  }

  // 2. Fallback to Gemini API (header auth, no ?key= query string)
  const apiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
  if (apiKey) {
    try {
      const result = await callGemini(apiKey, inputPrompt);
      if (result && result.title && result.summary) {
        const built = buildJournalisticArticle(result.title, result.summary, result.body || result.summary, sourceName, sourceUrl);
        const qCheck = validateVietnameseQuality(built);
        if (qCheck.ok) {
          return { ...built, usedAi: true, provider: "gemini:gemini-2.5-flash" };
        }
        console.warn(`[Synthesizer] Gemini output sanitized after Quality Gate warning (${qCheck.reason}).`);
        return {
          ...built,
          title: stripForeignScriptArtifacts(built.title),
          summary: stripForeignScriptArtifacts(built.summary),
          body: stripForeignScriptArtifacts(built.body),
          usedAi: false,
          provider: "gemini:sanitized-draft",
        };
      }
    } catch (err) {
      console.warn(`[Synthesizer] Gemini API call failed: ${err.message}. Falling back to GTX...`);
    }
  }

  // 2. High-speed, high-fidelity neural translation engine
  try {
    const isEnTitle = !isVietnameseText(rawTitle);
    const isEnSummary = !isVietnameseText(rawSummary);
    const isEnBody = !isVietnameseText(rawBody);

    let titleVi = rawTitle;
    let summaryVi = rawSummary;
    let bodyVi = rawBody;

    if (isEnTitle) {
      titleVi = await translateToVietnamese(rawTitle);
    }

    if (isEnSummary) {
      // Clean chunk for summary
      const chunk = rawSummary.slice(0, 1500);
      summaryVi = await translateToVietnamese(chunk);
    }

    if (isEnBody) {
      // If body is long, translate paragraphs
      const paragraphs = rawBody.split(/\n+/).filter((p) => p.trim().length > 0).slice(0, 5);
      const translatedParas = [];
      for (const p of paragraphs) {
        if (p.trim().length > 0) {
          const safeChunk = truncateCleanly(p, 1000).replace(/\.\.\.$/, "");
          const trans = await translateToVietnamese(safeChunk);
          translatedParas.push(trans);
        }
      }
      bodyVi = translatedParas.join("\n\n");
    }

    return { ...buildJournalisticArticle(titleVi, summaryVi, bodyVi, sourceName, sourceUrl), usedAi: false, provider: "google-translate-gtx" };
  } catch (err) {
    console.error(`[Synthesizer] Synthesis pipeline error: ${err.message}`);
    // Absolute fallback: ensure title has Vietnamese marker
    const fallbackTitle = isVietnameseText(rawTitle) ? rawTitle : `[Bản tin Quốc tế] ${rawTitle}`;
    return buildJournalisticArticle(fallbackTitle, rawSummary, rawBody, sourceName, sourceUrl);
  }
}
