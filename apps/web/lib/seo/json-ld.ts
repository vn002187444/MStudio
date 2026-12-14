import { cleanText } from "@mstudio/ui";

export interface NewsArticleJsonLd {
  "@context": "https://schema.org";
  "@type": "NewsArticle";
  headline: string;
  description?: string;
  datePublished?: string;
  dateModified?: string;
  author?: {
    "@type": "Person" | "Organization";
    name: string;
  };
  publisher: {
    "@type": "Organization";
    name: string;
    url: string;
    logo?: {
      "@type": "ImageObject";
      url: string;
    };
  };
  mainEntityOfPage: {
    "@type": "WebPage";
    "@id": string;
  };
  image?: string[];
  inLanguage: "vi";
}

export function newsArticleJsonLd(
  article: {
    title: string;
    summary?: string;
    publishedAt?: string;
    modifiedAt?: string;
    author?: string;
    slug?: string;
    mainImage?: string;
  },
  siteOrigin: string
): NewsArticleJsonLd {
  const origin = siteOrigin.replace(/\/+$/, "");
  const canonicalUrl = `${origin}/bai-viet/${article.slug || ""}`;
  const cleanedTitle = cleanText(article.title) || article.title;
  const cleanedSummary = article.summary ? cleanText(article.summary) : undefined;
  const result: NewsArticleJsonLd = {
    "@context": "https://schema.org",
    "@type": "NewsArticle",
    headline: cleanedTitle,
    inLanguage: "vi",
    mainEntityOfPage: {
      "@type": "WebPage",
      "@id": canonicalUrl,
    },
    publisher: {
      "@type": "Organization",
      name: "MStudio Channel",
      url: origin,
      logo: {
        "@type": "ImageObject",
        url: `${origin}/favicon.svg`,
      },
    },
  };

  if (cleanedSummary) {
    result.description = cleanedSummary;
  }

  if (article.publishedAt) {
    result.datePublished = article.publishedAt;
  }

  if (article.modifiedAt || article.publishedAt) {
    result.dateModified = article.modifiedAt || article.publishedAt;
  }

  if (article.author) {
    result.author = {
      "@type": "Organization",
      name: cleanText(article.author) || article.author,
    };
  }

  if (article.mainImage) {
    result.image = [article.mainImage];
  }

  return result;
}