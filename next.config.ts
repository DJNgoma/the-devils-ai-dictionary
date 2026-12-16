import type { NextConfig } from "next";
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";

const isMobileExport = process.env.NEXT_OUTPUT_MODE === "export";

if (process.env.NODE_ENV === "development" && !isMobileExport) {
  initOpenNextCloudflareForDev();
}

const nextConfig: NextConfig = isMobileExport
  ? {
      output: "export",
      trailingSlash: true,
    }
  : {
      headers() {
        return [
          {
            source: "/:path*",
            headers: [
              { key: "X-Content-Type-Options", value: "nosniff" },
              { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
              { key: "X-Frame-Options", value: "SAMEORIGIN" },
              { key: "Content-Security-Policy", value: "frame-ancestors 'self'; base-uri 'self'" },
            ],
          },
        ];
      },
    };

export default nextConfig;
