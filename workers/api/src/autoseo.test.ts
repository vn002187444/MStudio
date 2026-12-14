import assert from "node:assert/strict";
import { test } from "node:test";
import type { D1Database } from "@cloudflare/workers-types";
import { openMigratedTestDb } from "@mstudio/db/testing";
import worker from "./index.ts";

async function setup() {
  const { db, close } = await openMigratedTestDb();
  const env = {
    DB: db as unknown as D1Database,
    ENVIRONMENT: "test",
    LOG_LEVEL: "error",
    AUTOSEO_PARTNER_SECRET: "test-autoseo-secret",
  } as unknown as Env;
  return { env, db, close };
}

test("GET /api/autoseo/health returns 200 OK for mstudio.minds.io.vn", async () => {
  const { env, close } = await setup();
  try {
    const res = await worker.fetch(
      new Request("https://api.example.com/api/autoseo/health"),
      env,
      { waitUntil: () => {} } as unknown as ExecutionContext,
    );
    assert.equal(res.status, 200);
    const data = (await res.json()) as {
      status: string;
      canPublish: boolean;
      site: string;
    };
    assert.equal(data.status, "ok");
    assert.equal(data.canPublish, true);
    assert.equal(data.site, "mstudio.minds.io.vn");
  } finally {
    close();
  }
});

test("POST /api/autoseo/publish strips markdown fences, unicode escapes, and duplicate H1 and exposes in /articles/sitemap", async () => {
  const { env, close } = await setup();
  try {
    const publishRes = await worker.fetch(
      new Request("https://api.example.com/api/autoseo/publish", {
        method: "POST",
        headers: {
          authorization: "Bearer test-autoseo-secret",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          title: "```markdown\nGi\\u00e1 smartphone c\\u00f3 th\\u1ec3 t\\u0103ng 30% n\\u0103m 2027\n```",
          slug: "gia-smartphone-co-the-tang-30-nam-2027",
          excerpt: "T\\u00f3m t\\u1eaft th\\u1ecb tr\\u01b0\\u1eddng smartphone 2027.",
          contentMarkdown:
            "```markdown\n## H1: Gi\\u00e1 smartphone c\\u00f3 th\\u1ec3 t\\u0103ng 30% n\\u0103m 2027\n\n### T\\u00f3m t\\u1eaft\n- N\\u1ed9i dung m\\u1edbi.\n```",
          categories: ["cong-nghe"],
        }),
      }),
      env,
      { waitUntil: () => {} } as unknown as ExecutionContext,
    );
    assert.equal(publishRes.status, 201);
    const pubJson = (await publishRes.json()) as {
      success: boolean;
      publishedUrl: string;
      slug: string;
    };
    assert.equal(pubJson.success, true);
    assert.equal(
      pubJson.publishedUrl,
      "https://mstudio.minds.io.vn/bai-viet/gia-smartphone-co-the-tang-30-nam-2027",
    );

    const artRes = await worker.fetch(
      new Request("https://api.example.com/articles/gia-smartphone-co-the-tang-30-nam-2027"),
      env,
      { waitUntil: () => {} } as unknown as ExecutionContext,
    );
    assert.equal(artRes.status, 200);
    const artData = (await artRes.json()) as {
      article: { title: string; body: string; canonicalUrl: string };
    };
    assert.equal(artData.article.title, "Giá smartphone có thể tăng 30% năm 2027");
    assert.ok(!artData.article.body.includes("```"));
    assert.ok(!artData.article.body.includes("H1:"));
    assert.ok(!artData.article.body.includes("\\u"));
    assert.match(artData.article.body, /^### Tóm tắt/);
    assert.equal(
      artData.article.canonicalUrl,
      "https://mstudio.minds.io.vn/bai-viet/gia-smartphone-co-the-tang-30-nam-2027",
    );

    const sitemapRes = await worker.fetch(
      new Request("https://api.example.com/articles/sitemap?limit=50000"),
      env,
      { waitUntil: () => {} } as unknown as ExecutionContext,
    );
    assert.equal(sitemapRes.status, 200);
    const sitemapData = (await sitemapRes.json()) as {
      rows: Array<{ slug: string; canonicalUrl: string }>;
    };
    assert.ok(
      sitemapData.rows.some(
        (r) =>
          r.slug === "gia-smartphone-co-the-tang-30-nam-2027" &&
          r.canonicalUrl ===
            "https://mstudio.minds.io.vn/bai-viet/gia-smartphone-co-the-tang-30-nam-2027",
      ),
    );
  } finally {
    close();
  }
});

test("POST /api/autoseo/publish maps alias/unknown categories without FOREIGN KEY failure", async () => {
  const { env, close } = await setup();
  try {
    const res1 = await worker.fetch(
      new Request("https://api.example.com/api/autoseo/publish", {
        method: "POST",
        headers: {
          authorization: "Bearer test-autoseo-secret",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          title: "Bài test ánh xạ chuyên mục Tin tức AI cho MStudio",
          slug: "test-category-mapping-tin-tuc-ai",
          contentMarkdown: "Nội dung bài viết kiểm thử chuyên mục Tin tức AI và Công nghệ tự động.",
          categories: ["Tin tức AI", "Công nghệ"],
        }),
      }),
      env,
      { waitUntil: () => {} } as unknown as ExecutionContext,
    );
    assert.equal(res1.status, 201);

    const res2 = await worker.fetch(
      new Request("https://api.example.com/api/autoseo/publish", {
        method: "POST",
        headers: {
          authorization: "Bearer test-autoseo-secret",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          title: "Bài test fallback chuyên mục hoàn toàn lạ không gây lỗi FK",
          slug: "test-unknown-category-fallback-fk",
          contentMarkdown: "Nội dung kiểm thử khi nguồn gửi lên chuyên mục chưa tồn tại trong bảng categories.",
          categories: ["chuyen-muc-la-chua-seed"],
        }),
      }),
      env,
      { waitUntil: () => {} } as unknown as ExecutionContext,
    );
    assert.equal(res2.status, 201);
  } finally {
    close();
  }
});
