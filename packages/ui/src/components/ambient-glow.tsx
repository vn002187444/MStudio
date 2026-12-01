import React from "react";
import { cn } from "../utils";

export const AmbientGlow = ({
  className,
  color = "rgba(37,99,235,0.15)",
  size = "500px",
}: {
  className?: string;
  color?: string;
  size?: string | number;
}) => {
  const sizeValue = typeof size === "number" ? `${size}px` : size;
  return (
    <div
      className={cn("pointer-events-none absolute inset-0 z-0 overflow-hidden", className)}
      aria-hidden="true"
    >
      <div
        className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full"
        style={{
          width: sizeValue,
          height: sizeValue,
          background: `radial-gradient(circle, ${color} 0%, transparent 70%)`,
        }}
      />
    </div>
  );
};

export { SpotlightGlow } from "./spotlight-glow";
