"use client";

import React, { useEffect, useRef, useState } from "react";
import { cn } from "../utils";

export const Hero3D = ({ className }: { className?: string }) => {
  const [active, setActive] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  // Defer canvas activation & desktop media check until browser idle so initial hydration has zero forced reflow
  useEffect(() => {
    if (typeof window === "undefined") return;

    const scheduleCheck = () => {
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      if (window.matchMedia("(max-width: 767px)").matches || window.matchMedia("(pointer: coarse)").matches) return;
      setActive(true);
    };

    if (typeof requestIdleCallback !== "undefined") {
      const idle = requestIdleCallback(scheduleCheck, { timeout: 2500 });
      return () => cancelIdleCallback(idle);
    } else {
      const timer = setTimeout(scheduleCheck, 2000);
      return () => clearTimeout(timer);
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let width = 0;
    let height = 0;

    let particles: { x: number; y: number; baseX: number; baseY: number; phaseX: number; phaseY: number; size: number }[] = [];
    let spacing = 40;
    let gridPath: Path2D;

    const initParticles = () => {
      particles = [];
      if (width <= 0 || height <= 0) return;
      for (let x = 0; x < width; x += spacing) {
        for (let y = 0; y < height; y += spacing) {
          particles.push({
            x,
            y,
            baseX: x,
            baseY: y,
            phaseX: x * 0.01,
            phaseY: y * 0.01,
            size: Math.random() * 1.5 + 0.5,
          });
        }
      }

      gridPath = new Path2D();
      for (let y = 0; y < height; y += spacing) {
        gridPath.moveTo(0, y);
        gridPath.lineTo(width, y);
      }
      for (let x = 0; x < width; x += spacing) {
        gridPath.moveTo(x, 0);
        gridPath.lineTo(x, height);
      }
    };

    let mouseX = 0;
    let mouseY = 0;
    let isIntersecting = true;

    const handlePointerMove = (e: PointerEvent) => {
      mouseX = e.offsetX;
      mouseY = e.offsetY;
    };

    const handlePointerLeave = () => {
      mouseX = width / 2;
      mouseY = height / 2;
    };

    container.addEventListener("pointermove", handlePointerMove, { passive: true });
    container.addEventListener("pointerleave", handlePointerLeave, { passive: true });

    const resizeObserver = new ResizeObserver((entries) => {
      if (!entries[0]) return;
      const { width: w, height: h } = entries[0].contentRect;
      if (w === 0 || h === 0) return;
      width = w;
      height = h;
      mouseX = w / 2;
      mouseY = h / 2;
      canvas.width = w;
      canvas.height = h;
      initParticles();
    });
    resizeObserver.observe(container);

    let animationFrameId: number;
    let time = 0;
    let isDrawing = false;

    const intersectionObserver = new IntersectionObserver((entries) => {
      isIntersecting = entries[0].isIntersecting;
      if (isIntersecting && !isDrawing) {
        isDrawing = true;
        animationFrameId = requestAnimationFrame(draw);
      } else if (!isIntersecting) {
        isDrawing = false;
      }
    });
    intersectionObserver.observe(container);

    let isLight =
      typeof document !== "undefined" &&
      (document.documentElement.classList.contains("light") ||
        document.documentElement.getAttribute("data-theme") === "light");

    const themeObserver = new MutationObserver(() => {
      isLight =
        document.documentElement.classList.contains("light") ||
        document.documentElement.getAttribute("data-theme") === "light";
    });

    if (typeof document !== "undefined") {
      themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["class", "data-theme"],
      });
    }

    const draw = () => {
      if (!isIntersecting) {
        isDrawing = false;
        return;
      }
      isDrawing = true;
      time += 0.01;

      ctx.fillStyle = isLight ? "#F1F5F9" : "#09090D";
      ctx.fillRect(0, 0, width, height);

      ctx.strokeStyle = isLight ? "rgba(15, 23, 42, 0.06)" : "rgba(255, 255, 255, 0.03)";
      ctx.lineWidth = 1;
      if (gridPath) {
        ctx.stroke(gridPath);
      }

      const baseAlpha = isLight ? 0.15 : 0.1;
      const batches: Record<number, typeof particles> = { 0: [] };
      for (let i = 2; i <= 9; i++) batches[i] = [];

      particles.forEach((p) => {
        const dx = mouseX - p.baseX;
        const dy = mouseY - p.baseY;
        const distSq = dx * dx + dy * dy;
        const wave = Math.sin(p.phaseX + time) * Math.cos(p.phaseY + time) * 10;

        if (distSq > 90000) {
          p.x = p.baseX;
          p.y = p.baseY + wave;
          batches[0].push(p);
        } else {
          const force = Math.max(0, 1 - distSq / 22500); // 150 * 150 = 22500
          p.x = p.baseX - dx * force * 0.1;
          p.y = p.baseY - dy * force * 0.1 + wave;

          // 350 * 350 = 122500, 300 * 300 = 90000
          const rawAlpha = isLight ? Math.max(baseAlpha, 0.85 - (distSq / 122500)) : Math.max(baseAlpha, 1 - (distSq / 90000));
          const activeAlphaIndex = Math.min(9, Math.max(2, Math.round(rawAlpha * 10)));
          batches[activeAlphaIndex].push(p);
        }
      });

      ctx.fillStyle = isLight ? `rgba(37, 99, 235, ${baseAlpha})` : `rgba(6, 182, 212, ${baseAlpha})`;
      ctx.beginPath();
      batches[0].forEach(p => {
        ctx.moveTo(p.x, p.y);
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      });
      ctx.fill();

      for (let i = 2; i <= 9; i++) {
        if (batches[i].length === 0) continue;
        const alpha = i / 10;
        ctx.fillStyle = isLight ? `rgba(37, 99, 235, ${alpha})` : `rgba(6, 182, 212, ${alpha})`;
        ctx.beginPath();
        batches[i].forEach(p => {
          ctx.moveTo(p.x, p.y);
          ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        });
        ctx.fill();
      }

      animationFrameId = requestAnimationFrame(draw);
    };

    animationFrameId = requestAnimationFrame(draw);

    return () => {
      container.removeEventListener("pointermove", handlePointerMove);
      container.removeEventListener("pointerleave", handlePointerLeave);
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      themeObserver.disconnect();
      cancelAnimationFrame(animationFrameId);
    };
  }, [active]);

  return (
    <div
      ref={containerRef}
      className={cn("relative w-full h-full overflow-hidden bg-[var(--void-deep)] transition-colors duration-500", className)}
    >
      <div className="absolute inset-0 bg-gradient-to-br from-[#09090D] via-[#0D1117] to-[#1a1a2e] [html.light_&]:from-[#F1F5F9] [html.light_&]:via-[#E2E8F0] [html.light_&]:to-[#CBD5E1]" />
      {active && (
        <canvas
          ref={canvasRef}
          className="absolute inset-0 z-10 block pointer-events-none transition-opacity duration-1000 opacity-100"
          aria-hidden="true"
        />
      )}
    </div>
  );
};
