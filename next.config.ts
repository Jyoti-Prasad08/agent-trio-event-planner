import type { NextConfig } from "next";
import { API_CSP_HEADER, STATIC_SECURITY_HEADERS } from "./src/lib/security/headers";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  ...(process.env.BUILD_STANDALONE === "true" ? { output: "standalone" as const } : {}),
  headers() {
    return Promise.resolve([
      {
        source: "/(.*)",
        headers: [...STATIC_SECURITY_HEADERS],
      },
      {
        source: "/api/(.*)",
        headers: [
          {
            key: "Content-Security-Policy",
            value: API_CSP_HEADER,
          },
        ],
      },
      {
        source: "/_next/static/(.*)",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
    ]);
  },
};

export default nextConfig;
