import type { Metadata } from "next";
import { siteOrigin } from "../lib/seo";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(siteOrigin()),
  title: "MStudio Channel",
  description: "MStudio Channel — tin tức evidence-first, biên tập có kiểm chứng.",
  alternates: {
    canonical: siteOrigin(),
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-video-preview": -1,
      "max-snippet": -1,
    },
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="vi" className="dark" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var m=localStorage.getItem("mstudio-theme-mode");var t=(m==="light"||m==="dark")?m:(function(){var h=new Date().getHours();return(h>=6&&h<18)?"light":"dark";})();var r=document.documentElement;r.setAttribute("data-theme",t);r.classList.toggle("light",t==="light");r.classList.toggle("dark",t!=="light");}catch(e){}})();`,
          }}
        />
        {/* Brand Identity: Dynamic SVG Favicon & PWA Manifest */}
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <script async src="https://www.googletagmanager.com/gtag/js?id=G-7E3NRR7PR3" />
        <script
          dangerouslySetInnerHTML={{
            __html: `window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','G-7E3NRR7PR3');`,
          }}
        />
        <link rel="apple-touch-icon" href="/favicon.svg" />
        <link rel="manifest" href="/site.webmanifest" />
        <meta name="theme-color" content="#07080B" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=5, viewport-fit=cover" />

        {/* Preconnect & DNS-Prefetch for Core Origins */}
        <link rel="preconnect" href="https://api-mstudio.minds.io.vn" />
        <link rel="dns-prefetch" href="https://api.mstudio.minds.io.vn" />
        <link rel="dns-prefetch" href="https://images.unsplash.com" />

        {/* Speculation Rules API for Instant Article Navigation on hover/pointerdown */}
        <script
          type="speculationrules"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              prefetch: [
                {
                  source: "document",
                  where: {
                    href_matches: "/bai-viet/*",
                  },
                  eagerness: "moderate",
                },
              ],
            }),
          }}
        />
      </head>
      <body className="bg-[#07080B] text-slate-100 antialiased min-h-screen selection:bg-cyan-500 selection:text-black">
        {children}
      </body>
    </html>
  );
}
