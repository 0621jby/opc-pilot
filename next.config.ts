import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // Treat this repository as one app even when the checkout sits below another
  // pnpm project. This keeps the standalone entry point and trace relocatable.
  outputFileTracingRoot: process.cwd(),
  // Local snapshots, databases and dedicated CLI login files are runtime-only.
  outputFileTracingExcludes: { "/*": ["./.local/**/*", "./.git/**/*", "./uploads/**/*", "./postgres-data/**/*", "./.env*"] },
  turbopack: { root: process.cwd() },
  poweredByHeader: false,
  serverExternalPackages: ["pg", "unpdf"],
  async headers() {
    return [{ source: "/:path*", headers: [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "X-Frame-Options", value: "DENY" },
    ] }];
  },
};

export default nextConfig;
