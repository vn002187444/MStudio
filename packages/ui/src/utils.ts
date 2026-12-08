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

export function decodeEntities(text: string): string {
  if (!text) return "";
  const unwrapped = text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  const pass1 = decodeEntitiesOnce(unwrapped);
  return pass1.includes("&") ? decodeEntitiesOnce(pass1) : pass1;
}

export function cleanText(text: string): string {
  if (!text) return "";
  return decodeEntities(text.replace(/<[^>]*>?/gm, ""));
}
