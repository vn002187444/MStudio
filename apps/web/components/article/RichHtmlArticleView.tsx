'use client';

import React, { useRef, useState } from 'react';

interface SourceItem {
  title: string;
  url: string;
  publisher?: string;
}

interface FaqItem {
  question: string;
  answer: string;
}

export interface RichHtmlArticleViewProps {
  slug: string;
  title: string;
  rawHtmlProxyUrl: string;
  keyTakeaways?: string[];
  faqs?: FaqItem[];
  sources?: SourceItem[];
  bodyParagraphs?: string[];
}

/**
 * Renders UAPP v2.1 RICH_HTML magazine articles via iframe src (zero RSC payload bloat)
 * while keeping semantic SSR summary/takeaways/FAQ/sources accessible to Googlebot & AI crawlers,
 * plus 1-click A4 PDF print export directly from the magazine frame.
 */
export default function RichHtmlArticleView({
  slug,
  title,
  rawHtmlProxyUrl,
  keyTakeaways = [],
  faqs = [],
  sources = [],
}: RichHtmlArticleViewProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [frameHeight, setFrameHeight] = useState<number>(1400);

  const handleLoad = () => {
    try {
      const doc = iframeRef.current?.contentWindow?.document;
      if (doc?.body) {
        const nextH = Math.max(900, doc.body.scrollHeight + 48);
        setFrameHeight(nextH);
      }
    } catch {
      // Cross-origin fallback keeps comfortable viewport height
    }
  };

  const handlePrintPdf = () => {
    try {
      iframeRef.current?.contentWindow?.print();
    } catch {
      window.print();
    }
  };

  return (
    <section className="space-y-6" data-article-slug={slug}>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
        <span className="text-sm font-medium text-slate-700">
          Phiên bản Tạp chí Chuyên sâu (Hỗ trợ in &amp; xuất PDF A4)
        </span>
        <button
          type="button"
          onClick={handlePrintPdf}
          className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition hover:bg-slate-700"
        >
          In / Xuất PDF A4
        </button>
      </div>

      {keyTakeaways.length > 0 && (
        <aside className="rounded-xl border border-blue-200 bg-blue-50/70 p-5">
          <h2 className="mb-3 text-base font-bold text-slate-900">Điểm nhấn cốt lõi</h2>
          <ul className="list-disc space-y-2 pl-5 text-sm text-slate-800">
            {keyTakeaways.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        </aside>
      )}

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <iframe
          ref={iframeRef}
          src={rawHtmlProxyUrl}
          title={title}
          onLoad={handleLoad}
          style={{ width: '100%', height: `${frameHeight}px`, border: 'none' }}
          sandbox="allow-same-origin allow-popups allow-modals"
          loading="eager"
        />
      </div>

      {faqs.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="mb-4 text-lg font-bold text-slate-900">Câu hỏi thường gặp</h2>
          <div className="space-y-4">
            {faqs.map((faq, idx) => (
              <details key={idx} className="rounded-lg border border-slate-100 bg-slate-50 p-4" open={idx === 0}>
                <summary className="cursor-pointer font-semibold text-slate-900">{faq.question}</summary>
                <p className="mt-2 text-sm leading-relaxed text-slate-700">{faq.answer}</p>
              </details>
            ))}
          </div>
        </section>
      )}

      {sources.length > 0 && (
        <footer className="rounded-xl border border-slate-200 bg-slate-50 p-5">
          <h2 className="mb-3 text-sm font-bold uppercase tracking-wide text-slate-700">
            Nguồn tham khảo &amp; Đối chiếu
          </h2>
          <ul className="space-y-2 text-sm">
            {sources.map((src, idx) => (
              <li key={idx}>
                <a
                  href={src.url}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className="font-medium text-blue-700 underline-offset-2 hover:underline"
                >
                  {src.title}
                </a>
                {src.publisher ? <span className="text-slate-500"> — {src.publisher}</span> : null}
              </li>
            ))}
          </ul>
        </footer>
      )}
    </section>
  );
}
