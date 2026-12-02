"use client";

import React from "react";

interface ArticleImageProps {
  src: string;
  fallbackSrc: string;
  alt?: string;
  className?: string;
  loading?: "lazy" | "eager";
  fetchPriority?: "high" | "low" | "auto";
  width?: number;
  height?: number;
}

export function ArticleImage({
  src,
  fallbackSrc,
  alt = "",
  className = "",
  loading = "lazy",
  fetchPriority,
  width,
  height,
}: ArticleImageProps) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      width={width}
      height={height}
      loading={loading}
      decoding="async"
      referrerPolicy="no-referrer"
      fetchPriority={fetchPriority}
      className={className}
      onError={(e) => {
        if (e.currentTarget.dataset.fallbackApplied) return;
        e.currentTarget.dataset.fallbackApplied = "1";
        if (e.currentTarget.src !== fallbackSrc) {
          e.currentTarget.src = fallbackSrc;
        }
      }}
    />
  );
}
