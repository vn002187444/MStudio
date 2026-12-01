"use client";

import React, { useEffect, useRef } from "react";
import { cn } from "../utils";

export const SpotlightGlow = ({
  className,
  color = "rgba(255,255,255,0.08)",
}: {
  className?: string;
  color?: string;
}) => {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    // Cache absolute document-relative position to prevent layout thrashing on mousemove/scroll
    let cachedX = 0;
    let cachedY = 0;
    let hasCached = false;

    const handleMouseEnter = () => {
      const rect = container.getBoundingClientRect();
      cachedX = rect.left + window.scrollX;
      cachedY = rect.top + window.scrollY;
      hasCached = true;
    };

    const handleMouseMove = (e: MouseEvent) => {
      if (!hasCached) {
        const rect = container.getBoundingClientRect();
        cachedX = rect.left + window.scrollX;
        cachedY = rect.top + window.scrollY;
        hasCached = true;
      }
      const x = e.pageX - cachedX;
      const y = e.pageY - cachedY;

      container.style.setProperty("--mouse-x", `${x}px`);
      container.style.setProperty("--mouse-y", `${y}px`);
    };

    const handleMouseLeave = () => {
      hasCached = false;
    };

    container.addEventListener("mouseenter", handleMouseEnter);
    container.addEventListener("mousemove", handleMouseMove);
    container.addEventListener("mouseleave", handleMouseLeave);

    return () => {
      container.removeEventListener("mouseenter", handleMouseEnter);
      container.removeEventListener("mousemove", handleMouseMove);
      container.removeEventListener("mouseleave", handleMouseLeave);
    };
  }, []);

  return (
    <div
      ref={containerRef}
      className={cn(
        "pointer-events-none absolute inset-0 z-10 overflow-hidden transition-opacity duration-300 opacity-0 group-hover:opacity-100",
        className
      )}
      style={{
        background: `radial-gradient(600px circle at var(--mouse-x, 0) var(--mouse-y, 0), ${color}, transparent 40%)`,
      }}
      aria-hidden="true"
    />
  );
};
