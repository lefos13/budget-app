import type { NextConfig } from "next";
import { LANDING_SESSION_COOKIE, shouldRewriteRootToLanding } from "./src/lib/landing-routing";
import { LEGACY_PAYMENT_VIEWS } from "./src/lib/upcoming-payments";
import { PAYMENTS_CALENDAR_HREF } from "./src/lib/payments-calendar";

/*
 * Two build shapes from one config:
 * - web (default): standalone server, redirects and the landing rewrite.
 * - mobile (`MOBILE_EXPORT=1`): a fully static export bundled by Capacitor; redirects and
 *   rewrites do not exist in a static export, so the client owns routing.
 */
const isMobileExport = process.env.MOBILE_EXPORT === "1";

const webConfig: NextConfig = {
  // Self-contained server.js + traced node_modules, so production ships a small artifact
  // and never runs pnpm install on the droplet.
  output: "standalone",

  // Dev only: the floating Next.js indicator sat on the phone bottom bar's first tab.
  devIndicators: false,

  // Dev only: extra hosts (e.g. a phone on the LAN) allowed to use dev resources such as
  // the HMR socket, comma-separated: ALLOWED_DEV_ORIGINS=192.168.1.20 pnpm dev -H 0.0.0.0
  allowedDevOrigins: process.env.ALLOWED_DEV_ORIGINS?.split(",").map((h) => h.trim()).filter(Boolean) ?? [],

  /*
   * The Greek landing is prerendered at `/el` but its public URL is `/` (`/en` stays as is).
   * Visitors without a session cookie (crawlers, link previews, logged-out users) get it at `/`;
   * signed-in users get the dashboard. A stale cookie still falls back to the client-side landing.
   */
  async redirects() {
    return [
      { source: "/el", destination: "/", permanent: true },
      // Alerts and Recurring became filters of the Payments screen: old links keep working.
      ...Object.entries(LEGACY_PAYMENT_VIEWS).map(([source, view]) => ({
        source,
        destination: `/payments?view=${view}`,
        permanent: true,
      })),
      // The old Calendar page became the calendar view of Payments.
      { source: "/calendar", destination: PAYMENTS_CALENDAR_HREF, permanent: true },
    ];
  },
  async rewrites() {
    // App Links verification lives under the well-known path, the handler under /api.
    const assetLinks = {
      source: "/.well-known/assetlinks.json",
      destination: "/api/well-known/assetlinks",
    };
    const beforeFiles = shouldRewriteRootToLanding(process.env)
      ? [{ source: "/", missing: [{ type: "cookie" as const, key: LANDING_SESSION_COOKIE }], destination: "/el" }, assetLinks]
      : [assetLinks];
    return { beforeFiles, afterFiles: [], fallback: [] };
  },
};

const mobileConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  devIndicators: false,
};

const nextConfig: NextConfig = isMobileExport ? mobileConfig : webConfig;

export default nextConfig;
