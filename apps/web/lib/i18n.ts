/**
 * Bilingual VI/EN taxonomy & UI copy helpers for MStudio Channel (Wave B).
 */

export type Locale = "vi" | "en";

export const CATEGORY_VI_LABELS: Record<string, string> = {
  "moi-nhat": "Mới nhất",
  "danh-cho-ban": "Dành cho bạn",
  "dang-nong": "Đang nóng",
  "thoi-su": "Thời sự",
  "the-gioi": "Thế giới",
  "kinh-doanh": "Kinh doanh",
  "kinh-te": "Kinh tế",
  "cong-nghe": "Công nghệ",
  "khoa-hoc": "Khoa học",
  "giai-tri": "Giải trí",
  "the-thao": "Thể thao",
  "doi-song": "Đời sống",
  "suc-khoe": "Sức khỏe",
  xe: "Xe",
  "ai-channel": "AI Channel",
  "goc-toi": "Góc Tối",
  blockchain: "Blockchain & Web3",
  "kham-pha": "Khám phá",
  "giao-duc": "Giáo dục",
};

export const CATEGORY_EN_LABELS: Record<string, string> = {
  "moi-nhat": "Latest",
  "danh-cho-ban": "For You",
  "dang-nong": "Trending",
  "thoi-su": "Current Affairs",
  "the-gioi": "World",
  "kinh-doanh": "Business",
  "kinh-te": "Economy",
  "cong-nghe": "Technology",
  "khoa-hoc": "Science",
  "giai-tri": "Entertainment",
  "the-thao": "Sports",
  "doi-song": "Lifestyle",
  "suc-khoe": "Health",
  xe: "Auto & Mobility",
  "ai-channel": "AI Channel",
  "goc-toi": "Dark Side",
  blockchain: "Blockchain & Web3",
  "kham-pha": "Explore",
  "giao-duc": "Education",
};

export function getCategoryLabel(slug: string | undefined, locale: Locale = "vi"): string {
  if (!slug) return locale === "en" ? "News" : "Tin tức";
  const map = locale === "en" ? CATEGORY_EN_LABELS : CATEGORY_VI_LABELS;
  return map[slug] || CATEGORY_VI_LABELS[slug] || slug;
}

export const UI_COPY = {
  vi: {
    editionName: "MStudio Channel — Tiếng Việt",
    switchToOther: "EN",
    switchTitle: "Chuyển sang phiên bản tiếng Anh (English Edition)",
    readInOther: "Read in English",
    backHome: "Trang chủ",
  },
  en: {
    editionName: "MStudio Channel — English Edition",
    editionSubtitle: "Evidence-first journalism, curated investigations, and international tech & market dispatches.",
    switchToOther: "VI",
    switchTitle: "Switch to Vietnamese Edition (Tiếng Việt)",
    readInOther: "Đọc bản tiếng Việt",
    backHome: "English Edition",
    allVietnamese: "Vietnamese Edition",
    keyTakeaways: "Key Takeaways",
    faqTitle: "Frequently Asked Questions",
    sourcesTitle: "Verified Sources",
    notTranslatedNotice: "This story is currently published in Vietnamese. An English edition is being prepared by our editorial desk.",
    readOriginalVi: "Read full Vietnamese article →",
    emptyTitle: "English dispatches are being curated",
    emptyBody: "Browse our latest verified stories below or switch to the Vietnamese edition for full real-time coverage.",
  },
} as const;
