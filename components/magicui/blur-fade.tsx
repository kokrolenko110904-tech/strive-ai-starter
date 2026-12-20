"use client";

import type { ReactNode } from "react";

type BlurFadeProps = {
  children: ReactNode;
  className?: string;
  delay?: number;
};

export function BlurFade({ children, className, delay = 0 }: BlurFadeProps) {
  return <div
    className={`blur-fade ${className ?? ""}`.trim()}
    style={{ animationDelay: `${delay}s` }}
  >
    {children}
  </div>;
}
