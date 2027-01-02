"use client";

import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

// 210mm at 96dpi: the width an A4 page is laid out at on screen.
export const A4_WIDTH_PX = 794;

// Shows its children laid out at an A4 page's width and shrunk to fit the
// screen, so a phone sees the same sheet that prints, not a squeezed reflow.
// Wider screens show it at full size. Printing ignores the scaling.
// The PDF export (src/lib/export-bill-pdf.ts) clears it from its copy.
export function A4Fit({ children }: { children: ReactNode }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<{ scale: number; height: number } | null>(null);

  useLayoutEffect(() => {
    const outerEl = outer.current;
    const innerEl = inner.current;
    if (!outerEl || !innerEl) return;
    const measure = () => {
      const scale = Math.min(1, outerEl.clientWidth / A4_WIDTH_PX);
      setFit({ scale, height: Math.ceil(innerEl.offsetHeight * scale) });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(outerEl);
    observer.observe(innerEl);
    return () => observer.disconnect();
  }, []);

  const style = fit ? ({ "--a4-scale": fit.scale, "--a4-height": `${fit.height}px` } as CSSProperties) : undefined;

  return (
    <div ref={outer} style={style} className="overflow-hidden h-[var(--a4-height,auto)] print:h-auto print:overflow-visible">
      <div
        ref={inner}
        data-a4-fit
        // Darker, slightly bolder text while shrunk; see globals.css.
        data-scaled={fit && fit.scale < 1 ? "" : undefined}
        className="w-[794px] origin-top-left [transform:scale(var(--a4-scale,1))] print:w-auto print:[transform:none]"
      >
        {children}
      </div>
    </div>
  );
}
