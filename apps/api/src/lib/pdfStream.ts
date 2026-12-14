import type { Response } from "express";

/**
 * Send a PDF as a stream of chunks. Vercel caps a function's response at 4.5 MB unless it is
 * streamed, so large PDFs (documents, paper books) must go out this way.
 */
const CHUNK = 512 * 1024;

export function sendPdf(res: Response, bytes: Uint8Array, fileName: string, disposition: "inline" | "attachment" = "inline") {
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `${disposition}; filename*=UTF-8''${encodeURIComponent(fileName)}`);
  res.setHeader("Cache-Control", "private, no-store");
  // No Content-Length: the body goes out chunked.
  for (let i = 0; i < bytes.length; i += CHUNK) res.write(Buffer.from(bytes.buffer, bytes.byteOffset + i, Math.min(CHUNK, bytes.length - i)));
  res.end();
}
