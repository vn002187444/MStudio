export function decodeEscapedUnicode(text) {
  if (!text || !String(text).includes("\\u")) return String(text || "");
  return String(text).replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) =>
    String.fromCharCode(parseInt(hex, 16))
  );
}

export function stripMarkdownFences(text) {
  if (!text) return "";
  const normalized = String(text)
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .trim();
  if (!normalized) return "";
  const lines = normalized.split("\n");
  const out = [];
  let inNonMarkdownCodeBlock = false;
  let strippedMarkdownWrapper = false;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    const openMatch = /^```([a-zA-Z0-9_-]*)$/.exec(trimmed);
    if (openMatch) {
      const lang = (openMatch[1] || "").toLowerCase();
      if (!inNonMarkdownCodeBlock) {
        if (lang === "markdown" || lang === "md" || lang === "html" || lang === "txt" || lang === "text") {
          strippedMarkdownWrapper = true;
          continue;
        }
        if (lang === "") {
          if (i === 0 || i === lines.length - 1 || strippedMarkdownWrapper) continue;
          const hasClosing = lines.slice(i + 1).some((l) => l.trim() === "```");
          if (!hasClosing) continue;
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

function normalizeTextForComparison(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function normalizeMarkdownBody(raw, articleTitle) {
  if (!raw) return "";
  const decoded = decodeEscapedUnicode(String(raw))
    .replace(/\\r\\n/g, "\n")
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\n");
  const unfenced = stripMarkdownFences(decoded);
  if (!unfenced) return "";

  const normalizedTitle = articleTitle ? normalizeTextForComparison(articleTitle) : "";
  const lines = unfenced.split("\n");
  const processed = [];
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
    const prevIsList = /^[-*]\s+/.test(prevLine.trim()) || /^\d+\.\s+/.test(prevLine.trim());
    if (isListLine && processed.length > 0 && prevLine !== "" && !prevIsList) {
      processed.push("");
    }
    processed.push(line);
  }

  return processed.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function cleanText(text) {
  if (!text) return "";
  const unfenced = stripMarkdownFences(decodeEscapedUnicode(text)).replace(
    /```(?:markdown|md|html|txt|text)?/gi,
    ""
  );
  return unfenced.replace(/<[^>]*>?/gm, "").trim();
}
