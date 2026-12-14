import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const ENTITY_MAP: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
  "&#39;": "'",
  "&nbsp;": " ",
  "&mdash;": "—",
  "&ndash;": "–",
  "&hellip;": "…",
  "&#8217;": "'",
  "&#8216;": "'",
  "&#8220;": '"',
  "&#8221;": '"',
  "&#038;": "&",
  "&copy;": "©",
  "&reg;": "®",
  "&trade;": "™",
  "&Agrave;": "À",
  "&Aacute;": "Á",
  "&Acirc;": "Â",
  "&Atilde;": "Ã",
  "&Egrave;": "È",
  "&Eacute;": "É",
  "&Ecirc;": "Ê",
  "&Igrave;": "Ì",
  "&Iacute;": "Í",
  "&Ograve;": "Ò",
  "&Oacute;": "Ó",
  "&Ocirc;": "Ô",
  "&Otilde;": "Õ",
  "&Ugrave;": "Ù",
  "&Uacute;": "Ú",
  "&Yacute;": "Ý",
  "&Ccedil;": "Ç",
  "&Ntilde;": "Ñ",
  "&agrave;": "à",
  "&aacute;": "á",
  "&acirc;": "â",
  "&atilde;": "ã",
  "&egrave;": "è",
  "&eacute;": "é",
  "&ecirc;": "ê",
  "&igrave;": "ì",
  "&iacute;": "í",
  "&icirc;": "î",
  "&iuml;": "ï",
  "&ograve;": "ò",
  "&oacute;": "ó",
  "&ocirc;": "ô",
  "&otilde;": "õ",
  "&ugrave;": "ù",
  "&uacute;": "ú",
  "&yacute;": "ý",
  "&ccedil;": "ç",
  "&ntilde;": "ñ",
};

function decodeEntitiesOnce(text: string): string {
  return text.replace(/&(?:[a-z\d]+|#\d+|#x[a-f\d]+);/gi, (entity) => {
    const exact = ENTITY_MAP[entity];
    if (exact !== undefined) return exact;
    const lower = entity.toLowerCase();
    const mapped = ENTITY_MAP[lower];
    if (mapped !== undefined) return mapped;
    if (lower.startsWith("&#x")) {
      const code = parseInt(lower.slice(3, -1), 16);
      if (!isNaN(code) && code > 0 && code <= 0x10ffff) {
        return String.fromCodePoint(code);
      }
    } else if (lower.startsWith("&#")) {
      const code = parseInt(lower.slice(2, -1), 10);
      if (!isNaN(code) && code > 0 && code <= 0x10ffff) {
        return String.fromCodePoint(code);
      }
    }
    return entity;
  });
}

export function decodeEscapedUnicode(text: string): string {
  if (!text || !text.includes("\\u")) return text || "";
  return text.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) =>
    String.fromCharCode(parseInt(hex, 16)),
  );
}

export function stripMarkdownFences(text: string): string {
  if (!text) return "";
  const normalized = text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .trim();
  if (!normalized) return "";
  const lines = normalized.split("\n");
  const out: string[] = [];
  let inNonMarkdownCodeBlock = false;
  let strippedMarkdownWrapper = false;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    const openMatch = /^```([a-zA-Z0-9_-]*)$/.exec(trimmed);
    if (openMatch) {
      const lang = (openMatch[1] || "").toLowerCase();
      if (!inNonMarkdownCodeBlock) {
        if (
          lang === "markdown" ||
          lang === "md" ||
          lang === "html" ||
          lang === "txt" ||
          lang === "text"
        ) {
          strippedMarkdownWrapper = true;
          continue;
        }
        if (lang === "") {
          if (i === 0 || i === lines.length - 1 || strippedMarkdownWrapper) {
            continue;
          }
          const hasClosing = lines.slice(i + 1).some((l) => l.trim() === "```");
          if (!hasClosing) {
            continue;
          }
          inNonMarkdownCodeBlock = true;
          out.push(lines[i]);
          continue;
        }
        inNonMarkdownCodeBlock = true;
        out.push(lines[i]);
        continue;
      } else if (lang === "") {
        inNonMarkdownCodeBlock = false;
        out.push(lines[i]);
        continue;
      }
    }
    out.push(lines[i]);
  }

  return out
    .join("\n")
    .replace(/^\s*```(?:markdown|md|html|txt|text)?\s*\n?/i, "")
    .replace(/\n?\s*```\s*$/i, "")
    .trim();
}

function normalizeTextForComparison(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function normalizeMarkdownBody(
  raw?: string | null,
  articleTitle?: string,
): string {
  if (!raw) return "";
  const decoded = decodeEscapedUnicode(raw)
    .replace(/\\r\\n/g, "\n")
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\n");
  const unfenced = stripMarkdownFences(decoded);
  if (!unfenced) return "";

  const normalizedTitle = articleTitle ? normalizeTextForComparison(articleTitle) : "";
  const lines = unfenced.split("\n");
  const processed: string[] = [];
  let seenContent = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!seenContent && !trimmed) continue;

    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const rawHeadingText = headingMatch[2].trim();
      const hasExplicitH1Marker = /^H1:\s*/i.test(rawHeadingText);
      const cleanedHeadingText = rawHeadingText.replace(/^H[1-6]:\s*/i, "").trim();

      if (!seenContent && (level === 1 || hasExplicitH1Marker)) {
        const normHeading = normalizeTextForComparison(cleanedHeadingText);
        if (
          hasExplicitH1Marker ||
          !normalizedTitle ||
          normHeading === normalizedTitle ||
          normHeading.startsWith(normalizedTitle) ||
          normalizedTitle.startsWith(normHeading)
        ) {
          seenContent = true;
          continue;
        }
      }

      seenContent = true;
      const targetLevel = level === 1 ? 2 : level;
      if (processed.length > 0 && processed[processed.length - 1] !== "") {
        processed.push("");
      }
      processed.push(`${"#".repeat(targetLevel)} ${cleanedHeadingText}`);
      processed.push("");
      continue;
    }

    seenContent = true;
    const isListLine = /^[-*]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed);
    const prevLine = processed[processed.length - 1] ?? "";
    const prevIsList =
      /^[-*]\s+/.test(prevLine.trim()) || /^\d+\.\s+/.test(prevLine.trim());

    if (isListLine && processed.length > 0 && prevLine !== "" && !prevIsList) {
      processed.push("");
    }
    processed.push(line);
  }

  return processed.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function decodeEntities(text?: string | null): string {
  if (!text) return "";
  const decoded = decodeEscapedUnicode(text);
  const unwrapped = decoded.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  const pass1 = decodeEntitiesOnce(unwrapped);
  return pass1.includes("&") ? decodeEntitiesOnce(pass1) : pass1;
}

export function cleanText(text?: string | null): string {
  if (!text) return "";
  const unfenced = stripMarkdownFences(decodeEscapedUnicode(text)).replace(
    /```(?:markdown|md|html|txt|text)?/gi,
    "",
  );
  return decodeEntities(unfenced.replace(/<[^>]*>?/gm, "")).trim();
}
