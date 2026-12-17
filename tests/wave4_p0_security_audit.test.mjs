import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

test("C-01/C-02/C-03: Zero hardcoded Master PIN or static Admin token in API and Studio", () => {
  const targets = [
    "workers/api/src/index.ts",
    "apps/studio/components/cms-actions.tsx",
    "apps/studio/app/seo/page.tsx",
    "apps/studio/app/ai-desk/page.tsx",
    "apps/studio/app/email/page.tsx",
  ];
  for (const rel of targets) {
    const src = read(rel);
    assert.ok(!src.includes("272113000"), `${rel} still contains hardcoded Master PIN`);
    assert.ok(
      !src.includes("f53d9495ecf616aa1d771f82c5b06d8b0f4c3c5153fa6ff69ea9a620f310b77f"),
      `${rel} still contains static Admin token`,
    );
  }
});

test("C-04/M-02: bkns-api fail-closed secrets, POST-only mutating routes, no ?token=", () => {
  const appJs = read("deploy/bkns-api/app.js");
  assert.ok(!appJs.includes("mstudio_ingest_secret_2026"), "backdoor token still in app.js");
  assert.ok(!appJs.includes("autoseo_sec_mstudio_live_2026"), "hardcoded autoseo secret still in app.js");
  assert.ok(!appJs.includes('searchParams.get("token")'), "?token= query auth still allowed");
  assert.ok(appJs.includes('url.pathname === "/health" && method === "GET"'), "missing GET /health");

  const s3Js = read("deploy/bkns-api/s3-mirror.js");
  assert.ok(!s3Js.includes("minioadmin_secure_pass_2026"), "hardcoded MinIO secret still in s3-mirror.js");
});

test("C-05: workers/publish enforces Bearer auth middleware on /articles/*", () => {
  const pubTs = read("workers/publish/src/index.ts");
  assert.ok(pubTs.includes('app.use("/articles/*"'), "missing /articles/* auth middleware");
  assert.ok(pubTs.includes("verifyBearer("), "missing verifyBearer call in publish worker");
});

test("Google Indexing API pings mstudio.minds.io.vn/bai-viet/<slug>", () => {
  const apiTs = read("workers/api/src/index.ts");
  assert.ok(!apiTs.includes("https://minds.io.vn/${row.slug}"), "wrong Indexing API domain still present");
  assert.ok(apiTs.includes("https://mstudio.minds.io.vn/bai-viet/${row.slug}"), "missing corrected Indexing URL");
});

test("Ollama Local integrated in synthesizer.js & model-gateway, Gemini key uses header", () => {
  const synthJs = read("deploy/bkns-api/synthesizer.js");
  assert.ok(synthJs.includes("callOllama("), "Ollama missing in synthesizer.js");
  assert.ok(!synthJs.includes("?key=${apiKey}"), "Gemini API key still passed in URL query");
  assert.ok(synthJs.includes('"x-goog-api-key": apiKey'), "Gemini header auth missing");
  assert.ok(fs.existsSync(path.join(ROOT, "packages/ai/model-gateway/src/ollama.ts")));
  assert.ok(fs.existsSync(path.join(ROOT, "packages/ai/model-gateway/src/router.ts")));
});

test("Wave 2 & Wave 4: Sitemap Index, Stored XSS escape, Studio middleware, Analytics L-01", () => {
  assert.ok(read("apps/web/app/sitemap.xml/route.ts").includes("buildSitemapIndexXml"));
  assert.ok(read("apps/web/app/(public)/bai-viet/[slug]/page.tsx").includes("function escapeHtml("));
  assert.ok(fs.existsSync(path.join(ROOT, "apps/studio/middleware.ts")));
  assert.ok(read("workers/analytics/src/index.ts").includes("INTERNAL_ANALYTICS_TOKEN"));
});
