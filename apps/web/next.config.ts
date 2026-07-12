import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV !== "production";

// Clerk needs its Frontend API reachable via script/connect/img AND frame
// (hidden iframe for session-cookie sync — without frame-src the sign-in
// component hangs blank and sessions can't be restored on reload).
const clerk = "https://*.clerk.accounts.dev";
const clerkImg = "https://img.clerk.com";
const turnstile = "https://challenges.cloudflare.com";

// Dev also needs the HMR websocket and the local agent service.
const devConnect = isDev ? " ws://localhost:3000 http://localhost:8000" : "";

// Security headers per spec §10.
const securityHeaders = [
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      `script-src 'self' 'unsafe-inline' 'unsafe-eval' ${clerk} ${turnstile}`,
      "style-src 'self' 'unsafe-inline'",
      `img-src 'self' data: blob: ${clerkImg} ${clerk}`,
      "font-src 'self' data:",
      `connect-src 'self' ${clerk} ${clerkImg} https://clerk-telemetry.com${devConnect}`,
      `frame-src 'self' ${clerk} ${turnstile}`,
      "worker-src 'self' blob:",
    ].join("; "),
  },
];

const nextConfig: NextConfig = {
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
};

export default nextConfig;
