import path from "node:path";
import { loadEnvConfig } from "@next/env";
import type { NextConfig } from "next";

// Single .env lives at the repo root, shared by web and api.
loadEnvConfig(path.resolve(process.cwd(), "../.."));

// A trailing slash would make "//api/..." upstream, which Vercel 308s back to
// "/api/..." on the web domain: an endless redirect loop.
const API_URL = (process.env.API_URL ?? "http://localhost:4000").trim().replace(/\/+$/, "");

const nextConfig: NextConfig = {
  env: {
    JWT_SECRET: process.env.JWT_SECRET ?? "",
  },
  // The browser only ever talks to Next; /api/* is forwarded to the Express API.
  // Keeps the auth cookie same-origin and avoids CORS.
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API_URL}/api/:path*` }];
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    root: path.resolve(process.cwd(), "../.."),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
