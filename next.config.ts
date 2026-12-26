import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // QRTAMS pages render per-request against RLS-scoped Supabase data (session
  // cookies); the experimental cacheComponents model is disabled so that
  // `export const dynamic = "force-dynamic"` route configs remain supported.
  cacheComponents: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
