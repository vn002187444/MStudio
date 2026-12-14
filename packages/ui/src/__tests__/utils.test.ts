import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  cleanText,
  decodeEntities,
  decodeEscapedUnicode,
  normalizeMarkdownBody,
  stripMarkdownFences,
} from "../utils.ts";

describe("packages/ui utils", () => {
  it("decodes escaped unicode sequences", () => {
    assert.equal(
      decodeEscapedUnicode("Gi\\u00e1 smartphone \\u0111ang t\\u0103ng"),
      "Giá smartphone đang tăng",
    );
  });

  it("strips leading/trailing/orphan markdown fences while keeping real inner code blocks", () => {
    const wrapped = [
      "```markdown",
      "## H1: Giá smartphone có thể tăng 30% năm 2027",
      "",
      "### Tóm tắt",
      "- Ý chính 1",
      "```",
    ].join("\n");
    const stripped = stripMarkdownFences(wrapped);
    assert.ok(!stripped.includes("```"));
    assert.match(stripped, /^## H1: Giá smartphone/);

    const bareWrappedWithWhitespace = "\n\n```\n# Tiêu đề\n\nNội dung bài viết.\n```\n\n";
    assert.equal(
      stripMarkdownFences(bareWrappedWithWhitespace),
      "# Tiêu đề\n\nNội dung bài viết.",
    );

    const withInnerCode = [
      "```markdown",
      "## Ví dụ cấu hình",
      "",
      "```json",
      '{"ok": true}',
      "```",
      "```",
    ].join("\n");
    const innerResult = stripMarkdownFences(withInnerCode);
    assert.ok(innerResult.includes("```json"));
    assert.ok(!innerResult.startsWith("```markdown"));
    assert.ok(!innerResult.endsWith("```\n```"));
  });

  it("normalizes markdown body: strips fences, unicode escapes, and duplicate H1", () => {
    const raw =
      "```markdown\\n## H1: Gi\\u00e1 smartphone c\\u00f3 th\\u1ec3 t\\u0103ng 30% n\\u0103m 2027 | Price surge\\n\\n### T\\u00f3m t\\u1eaft AEO\\n- **Ti\\u1ebfng Vi\\u1ec7t:** D\\u1ef1 b\\u00e1o m\\u1edbi.\\n```";
    const normalized = normalizeMarkdownBody(
      raw,
      "Giá smartphone có thể tăng 30% năm 2027",
    );
    assert.ok(!normalized.includes("```"));
    assert.ok(!normalized.includes("\\u"));
    assert.ok(!normalized.includes("H1:"));
    assert.match(normalized, /^### Tóm tắt AEO/);
    assert.ok(normalized.includes("- **Tiếng Việt:** Dự báo mới."));
  });

  it("cleanText strips fences, html tags, and decodes entities + unicode escapes", () => {
    const dirty = "```markdown\n<b>Gi\\u00e1 &amp; Th\\u1ecb tr\\u01b0\\u1eddng</b>```";
    assert.equal(cleanText(dirty), "Giá & Thị trường");
    assert.equal(decodeEntities("Tin &amp; B\\u00e0i"), "Tin & Bài");
  });
});
