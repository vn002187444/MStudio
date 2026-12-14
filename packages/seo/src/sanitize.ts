export function decodeEscapedUnicode(value: string): string {
  if (!value || !value.includes("\\u")) return value || "";
  return value.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) =>
    String.fromCharCode(parseInt(hex, 16)),
  );
}

export function stripMarkdownFences(value: string): string {
  if (!value) return "";
  const normalized = value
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

export function cleanSeoText(value?: string | null): string {
  if (!value) return "";
  const decoded = decodeEscapedUnicode(value)
    .replace(/\\r\\n/g, " ")
    .replace(/\\n/g, " ")
    .replace(/\\r/g, " ");
  const unfenced = stripMarkdownFences(decoded).replace(
    /```(?:markdown|md|html|txt|text)?/gi,
    "",
  );
  return unfenced
    .replace(/<[^>]*>?/gm, " ")
    .replace(/[\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
