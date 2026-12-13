import { readFileSync } from "node:fs";

/**
 * Noto Sans (assets/fonts, OFL) for the PDFs: the built-in PDF fonts have no ₹ glyph.
 * Referenced as `new URL(literal, import.meta.url)` so Vercel's file tracing bundles the files
 * with the function. Same relative path from src/lib and dist/lib. Read once, on first use.
 */
let cache: { regular: Buffer; semibold: Buffer } | null = null;

export function pdfFonts() {
  cache ??= {
    regular: readFileSync(new URL("../../assets/fonts/NotoSans-Regular.ttf", import.meta.url)),
    semibold: readFileSync(new URL("../../assets/fonts/NotoSans-SemiBold.ttf", import.meta.url)),
  };
  return cache;
}
