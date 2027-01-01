/**
 * What this file does:
 * Configures Next.js for our deployment on Vercel.
 * Keeping it minimal ensures smooth serverless builds with zero surprises.
 */

import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Keep server-only packages like mammoth cleanly bundled in Node.js routes
  serverExternalPackages: ["mammoth"],
  // Guarantee KB JSON/Markdown files are always traced into Vercel serverless functions
  outputFileTracingIncludes: {
    "/api/**": ["./src/data/kb/**/*"],
  },
};

export default nextConfig;
