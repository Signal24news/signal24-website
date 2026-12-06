/** @type {import('next').NextConfig} */
const nextConfig = {
  // Pure static HTML export for Cloudflare Pages (0 runtime server CPU, unlimited edge bandwidth).
  // Dynamic endpoints (/api/subscribe, /api/auth, /api/callback, /api/watchdog, /api/watchdog-trigger)
  // are served natively by Cloudflare Pages Functions in /functions/api/.
  output: 'export',
  images: {
    // Images in /public/uploads/ are already sized to 1600px and compressed.
    unoptimized: true,
    remotePatterns: [
      { protocol: 'https', hostname: '**' },
    ],
  },
  experimental: {
    scrollRestoration: true,
  },
};

module.exports = nextConfig;
