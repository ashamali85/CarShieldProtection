import type { NextConfig } from "next";

/** Where the brand images and intro video are hosted. */
const CDN = "https://d2ol7oe51mr4n9.cloudfront.net";

/**
 * Content Security Policy: only this site's own scripts, styles and fonts; images from here, the CDN
 * or inline brand logos (data:); never framed by another site. Next.js inlines a small bootstrap
 * script, hence 'unsafe-inline' for scripts (no third-party script can load).
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${CDN}`,
  `media-src 'self' ${CDN}`,
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  // https is already enforced by Strict-Transport-Security (below).
].join("; ");

const SECURITY_HEADERS = [
  { key: "Content-Security-Policy", value: CSP },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      // Signed-in data must never be kept by shared caches.
      { source: "/api/:path*", headers: [{ key: "Cache-Control", value: "private, no-store" }] },
    ];
  },
  cacheComponents: true,
  partialPrefetching: true,
  // PGlite (local development database) loads its WebAssembly from disk.
  // Chrome (for PDF exports) and exceljs run as plain Node packages, not bundled.
  serverExternalPackages: ["@electric-sql/pglite", "@sparticuz/chromium", "puppeteer-core", "exceljs"],
  // The PDF export reads Chrome's compressed binary and the Arabic fonts from disk at run time.
  outputFileTracingIncludes: {
    // Keys are picomatch globs matched against the route path.
    "/*/finance/export/*": ["./node_modules/@sparticuz/chromium/bin/**", "./node_modules/@fontsource-variable/readex-pro/files/readex-pro-{arabic,latin}-wght-normal.woff2"],
  },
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
