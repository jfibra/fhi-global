/** @type {import('next').NextConfig} */

import embedHosts from "./lib/embed-hosts.json" with { type: "json" }

const isProd = process.env.NODE_ENV === "production"

// ── External origins used by the app ────────────────────────────────────────
// The env-configured Supabase project (storage + API + realtime). The legacy
// project that used to be allowlisted alongside it is dead (HTTP 402, storage
// quota) and its media has moved into public/ — the only remaining reference
// is features/business-card/card-render.ts, which awaits re-uploaded artwork.
const SUPABASE_ENV_HOST = process.env.NEXT_PUBLIC_SUPABASE_URL
  ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).host
  : ""
const SUPABASE_HOSTS = SUPABASE_ENV_HOST ? [SUPABASE_ENV_HOST] : []
const SUPABASE_HTTPS = SUPABASE_HOSTS.map((h) => `https://${h}`).join(" ")
const SUPABASE_CONNECT = SUPABASE_HOSTS.map((h) => `https://${h} wss://${h}`).join(" ")
// Vercel Analytics
const VERCEL_SCRIPTS = "va.vercel-scripts.com"
const VERCEL_VITALS  = "vitals.vercel-insights.com"
// Cloudflare Web Analytics (beacon injected by the Cloudflare proxy in front of the site)
const CF_INSIGHTS_SCRIPT = "static.cloudflareinsights.com"
const CF_INSIGHTS_API    = "cloudflareinsights.com"
// Flag images (hero section)
const FLAGCDN        = "flagcdn.com"
// Google Maps JavaScript API (buy page map)
const MAPS_API       = "maps.googleapis.com"
const MAPS_GSTATIC   = "maps.gstatic.com"
// Ebook PDFs, framed by the dashboard reader (keep in sync with EBOOK_FRAME_HOSTS in lib/ebooks.ts)
const EBOOK_PDF_HOST = "https://leuteriorealty.com"
// S3 bucket holding uploaded files. Framed by the sale-attachments viewer so a
// PDF previews in the browser's native reader instead of forcing a download.
// The exact host is derived from S3_PUBLIC_URL rather than wildcarding
// *.amazonaws.com — this directive should reach one bucket, not all of AWS.
const S3_FRAME_HOST = process.env.S3_PUBLIC_URL
  ? `https://${new URL(process.env.S3_PUBLIC_URL).host}`
  : ""
// 360° virtual-tour players framed on project pages. The list is shared with
// lib/media-embed.ts (which only embeds hosts on it) so the CSP and the
// classifier can never disagree — add a provider in the JSON, not here.
const TOUR_FRAME_HOSTS = embedHosts.virtualTourFrameHosts.join(" ")
// YouTube poster thumbnails for the click-to-play video tiles
const YT_THUMBS = "i.ytimg.com"

// ── Content-Security-Policy ──────────────────────────────────────────────────
// next/font/google self-hosts our own fonts at build-time; the Google Maps JS API
// still loads its Roboto stylesheet from fonts.googleapis.com (and the font files
// from fonts.gstatic.com), and Tag Manager's measurement pixel is an <img> on
// www.googletagmanager.com — all three were being blocked on every project page.
// Next.js App Router requires 'unsafe-inline' for its runtime chunk hydration scripts
// and 'unsafe-eval' for dev-mode source maps (remove in strict-prod if desired).
const CSP = [
  // Fallback for anything not matched below
  `default-src 'self'`,

  // JS: own scripts + Next.js inline chunks + Vercel Analytics + Google Maps + GA4
  `script-src 'self' 'unsafe-inline' 'unsafe-eval' https://${MAPS_API} https://${MAPS_GSTATIC} ${VERCEL_SCRIPTS} https://${CF_INSIGHTS_SCRIPT} https://www.googletagmanager.com`,

  // CSS: Tailwind / Next.js injects inline styles; Google Maps JS loads its font stylesheet
  `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com`,

  // Images: own assets, data URIs, blob previews, Supabase, flag CDN, maps, Google avatars, S3/CloudFront (listing + project media), YouTube thumbnails
  `img-src 'self' data: blob: ${SUPABASE_HTTPS} https://${FLAGCDN} https://${YT_THUMBS} https://${MAPS_API} https://${MAPS_GSTATIC} https://*.google.com https://*.googleapis.com https://*.gstatic.com https://*.ggpht.com https://*.googleusercontent.com https://*.amazonaws.com https://*.cloudfront.net https://gravatar.com https://*.gravatar.com https://*.google-analytics.com https://www.googletagmanager.com`,

  // Fonts: self-hosted via next/font, plus the Roboto files the Google Maps JS stylesheet pulls in
  `font-src 'self' data: https://fonts.gstatic.com`,

  // XHR / fetch: Supabase REST + Auth + Realtime, Vercel Analytics, Google Maps, GA4
  `connect-src 'self' ${SUPABASE_CONNECT} https://${VERCEL_VITALS} https://${VERCEL_SCRIPTS} https://${MAPS_API} https://${MAPS_GSTATIC} https://*.googleapis.com https://${CF_INSIGHTS_API} https://*.google-analytics.com https://www.googletagmanager.com`,

  // Camera / microphone captured media (face-verify & ID-capture steps)
  // + FHI's films on S3 (About page), streamed as web-optimised MP4
  `media-src 'self' blob: https://*.amazonaws.com https://*.cloudfront.net`,

  // Web workers (Next.js may spawn them in dev)
  `worker-src 'self' blob:`,

  // No plugins / Flash / PDFs embedded via <object>/<embed>
  `object-src 'none'`,

  // Framed content: the ebook host and the uploads bucket (dashboard PDF
  // readers), video players (agent-website heroes + project media tiles),
  // and the virtual-tour providers from lib/embed-hosts.json (project media
  // tiles). Google sign-in uses a full-page redirect, not a frame.
  `frame-src ${EBOOK_PDF_HOST}${S3_FRAME_HOST ? ` ${S3_FRAME_HOST}` : ""} https://www.youtube-nocookie.com https://www.youtube.com https://player.vimeo.com https://www.facebook.com https://www.instagram.com https://www.tiktok.com https://drive.google.com ${TOUR_FRAME_HOSTS}`,
  // Prevent this app from being embedded in iframes elsewhere
  `frame-ancestors 'none'`,

  // Restrict <form> submissions to same origin
  `form-action 'self'`,

  // Lock <base> tag (prevents base-tag injection attacks)
  `base-uri 'self'`,

  // In dev over http://localhost, this upgrades RSC fetches to https:// and breaks navigation
  // ("TypeError: Failed to fetch"). Keep only for production behind HTTPS.
  ...(isProd ? [`upgrade-insecure-requests`] : []),
]
  .join("; ")

// ── Security headers applied to every route ──────────────────────────────────
const SECURITY_HEADERS = [
  // HSTS is for HTTPS production only; sending it during local HTTP dev can confuse browsers.
  ...(isProd
    ? [
        {
          key: "Strict-Transport-Security",
          value: "max-age=63072000; includeSubDomains; preload",
        },
      ]
    : []),

  // === Content sniffing ===
  {
    key: "X-Content-Type-Options",
    value: "nosniff",
  },

  // === Clickjacking (belt-and-suspenders with CSP frame-ancestors) ===
  {
    key: "X-Frame-Options",
    value: "DENY",
  },

  // === Referrer policy ===
  {
    key: "Referrer-Policy",
    value: "strict-origin-when-cross-origin",
  },

  // === Permissions / feature policy ===
  {
    key: "Permissions-Policy",
    // Allow camera only (needed for ID / selfie capture). Deny everything else.
    value: [
      "camera=(self)",
      "microphone=()",
      "geolocation=()",
      "payment=()",
      "usb=()",
      "interest-cohort=()",   // disables FLoC
    ].join(", "),
  },

  // === Content Security Policy ===
  {
    key: "Content-Security-Policy",
    value: CSP,
  },

  // === Cross-Origin policies ===
  {
    key: "Cross-Origin-Opener-Policy",
    value: "same-origin",
  },
  {
    key: "Cross-Origin-Resource-Policy",
    value: "same-origin",
  },
  // No X-Robots-Tag here on purpose. A blanket "index, follow" header used to ride
  // on every response and contradicted every page-level noindex (news articles that
  // are not property-relevant, business cards, permit verification, 404s) — Google
  // resolves the conflict to noindex, but two opposing signals are fragile. Indexing
  // is decided per page through the Metadata API (app/layout.tsx sets the site-wide
  // googleBot max-* directives); only the private paths below carry a header.
]

// Private surfaces (dashboards, APIs, sign-in): a noindex header on top of the base set.
const PRIVATE_NOINDEX_HEADERS = [
  ...SECURITY_HEADERS,
  { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive, nosnippet" },
]

// sharp's Linux build (sharp-linux-x64) links libvips at load time, and file
// tracing cannot see a dynamic-linker dependency, so Vercel's functions shipped
// without libvips-cpp.so and every route that imports sharp died on load with
// "Could not load the sharp module using the linux-x64 runtime" (Next bundles
// the libs only for its own, older sharp). Listed here for each route that
// imports sharp — directly or through lib/trakheesi, lib/logo-analysis,
// lib/materials. Keys match as fragments of the route path (picomatch
// `contains`), so no `[param]` brackets, which picomatch would read as a set.
const SHARP_LINUX_LIBS = ["./node_modules/@img/sharp-linux-x64/**/*", "./node_modules/@img/sharp-libvips-linux-x64/**/*"]

// The /forms covers render page 1 of each PDF on the server (lib/form-cover.ts).
// pdf.js reads its fonts, CMaps, wasm decoders and ICC profile off disk by path
// and loads @napi-rs/canvas through a require() built at run time — none of it
// visible to file tracing — and the canvas is a prebuilt native binary per
// platform (linux-x64-gnu on Vercel).
const PDFJS_SERVER_FILES = [
  "./node_modules/pdfjs-dist/legacy/build/pdf.mjs",
  "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
  "./node_modules/pdfjs-dist/standard_fonts/**/*",
  "./node_modules/pdfjs-dist/cmaps/**/*",
  "./node_modules/pdfjs-dist/wasm/**/*",
  "./node_modules/pdfjs-dist/iccs/**/*",
  "./node_modules/@napi-rs/canvas/**/*",
  "./node_modules/@napi-rs/canvas-linux-x64-gnu/**/*",
]

const nextConfig = {
  // No "X-Powered-By: Next.js" — it only tells scanners what to aim at.
  poweredByHeader: false,
  // Debug escape hatch: lets a second `next dev` run from this directory
  // without fighting the primary one over .next/dev/lock. Inert unless the
  // env var is set.
  ...(process.env.NEXT_DEBUG_DIST_DIR ? { distDir: process.env.NEXT_DEBUG_DIST_DIR } : {}),
  outputFileTracingIncludes: {
    "/api/admin/projects/permit-link": SHARP_LINUX_LIBS,
    "/verify/permit/": SHARP_LINUX_LIBS,
    "/api/upload/developer": SHARP_LINUX_LIBS,
    "/certificate/send": SHARP_LINUX_LIBS,
    "/materials": SHARP_LINUX_LIBS,
    "/og/project/": SHARP_LINUX_LIBS,
    "/og/news/": SHARP_LINUX_LIBS,
    // The developer card draws the logo through ogPicture + ogJpeg; the SEO-page card reads two files from public/.
    "/og/developer/": SHARP_LINUX_LIBS,
    "/og/seo/": [...SHARP_LINUX_LIBS, "./public/og-default.jpg", "./public/FHI_Branding_White.png"],
    // Agent-site thumbnail (banner via ogPicture) and the event thumbnail (poster card).
    "/website/*/opengraph-image": SHARP_LINUX_LIBS,
    "/og/event/": SHARP_LINUX_LIBS,
    "/og/business-card/": SHARP_LINUX_LIBS,
    "/og/listing/": SHARP_LINUX_LIBS,
    // My Team "Top Sellers" poster — photos and the team logo through ogPicture, output through ogJpeg.
    "/api/my-team/share-image": SHARP_LINUX_LIBS,
    "/forms/cover/": PDFJS_SERVER_FILES,
    // Company report PDF — shrinks the brand logos with sharp before embedding them.
    "/api/admin/reports/company": SHARP_LINUX_LIBS,
    // Team performance report PDF — the team logo and brand marks go through sharp (lib/company-report/brand-images.ts).
    "/api/admin/teams/*/report": SHARP_LINUX_LIBS,
    // The same report for a team leader's own team.
    "/api/team/report": SHARP_LINUX_LIBS,
    // The agents' project brochure PDF (photo + logos re-encoded with sharp, lib/company-report/brand-images.ts).
    "/api/fhi-chat/brochure": SHARP_LINUX_LIBS,
    "/api/fhi-chat/report": SHARP_LINUX_LIBS,
    // The agents' project comparison sheet — the same photo pipeline as the brochure.
    "/api/fhi-chat/comparison": SHARP_LINUX_LIBS,
    // Birthday posters (FHI Assistant on demand + the daily greeting cron) — the member photo is re-encoded with sharp through ogPicture.
    "/api/admin/birthday-poster": SHARP_LINUX_LIBS,
    "/api/cron/birthdays": SHARP_LINUX_LIBS,
    // Meeting posters (FHI Assistant, redrawn 2026-11-12) — the skyline backdrop and the speaker photos go through ogPicture.
    "/api/admin/meeting-poster": SHARP_LINUX_LIBS,
    // "Email this poster" renders the same poster inside the admin chat route.
    "/api/admin/fhi-chat": SHARP_LINUX_LIBS,
    // The automatic event poster (lib/events/poster.tsx: backdrop through ogPicture, output through sharp) is drawn by
    // Claude's event tools, and again by updateEvent() on any save that changes what it prints — so the dashboard's
    // event routes reach it too. The card's Add photo upload re-encodes the picture with sharp.
    "/api/mcp/me": SHARP_LINUX_LIBS,
    "/api/admin/events": SHARP_LINUX_LIBS,
    "/api/events/cover": SHARP_LINUX_LIBS,
    // The project card's Add photos upload (a developer's Claude, lib/mcp/developer.ts) re-encodes each picture with sharp.
    "/api/projects/photos": SHARP_LINUX_LIBS,
  },
  // Loaded from node_modules at run time instead of bundled: @napi-rs/canvas is
  // a native addon, and pdf.js finds it, and its own data files, relative to
  // where it is installed (the /forms covers, lib/form-cover.ts).
  serverExternalPackages: ["pdfjs-dist", "@napi-rs/canvas"],
  typescript: {
    ignoreBuildErrors: true,
  },
  // Per-page prerender budget (default 60s). The dashboard materials/library
  // pages probe dozens of images with sharp at build time; on a loaded local
  // machine they queue-starve later pages past 60s and fail the whole build.
  // Clean CI builders finish far under the old limit, so this only adds
  // headroom where contention exists.
  staticPageGenerationTimeout: 180,
  // Bots that get BLOCKING (non-streamed) metadata. Setting this REPLACES
  // Next's default list (node_modules/next/dist/shared/lib/router/utils/html-bots.js),
  // so the default pattern is reproduced below and extended. The additions matter
  // for status codes: with streaming, a notFound() thrown in generateMetadata can
  // only swap the UI after a 200 is already on the wire — blocking metadata is what
  // lets dead URLs answer crawlers with a real HTTP 404. Googlebot is deliberately
  // NOT in Next's default list (it can stream); we add it so soft-404s stay fixed
  // even if a loading boundary is ever reintroduced above the detail routes.
  htmlLimitedBots:
    /[\w-]+-Google|Google-[\w-]+|Googlebot|Chrome-Lighthouse|Slurp|DuckDuckBot|baiduspider|yandex|sogou|bitlybot|tumblr|vkShare|quora link preview|redditbot|ia_archiver|Bingbot|BingPreview|applebot|PetalBot|facebookexternalhit|facebookcatalog|Twitterbot|LinkedInBot|Slackbot|Discordbot|WhatsApp|SkypeUriPreview|Yeti|googleweblight|OAI-SearchBot|ChatGPT-User|PerplexityBot|Perplexity-User|Claude-User|Claude-SearchBot/i,
  images: {
    unoptimized: false,
    // Serve optimized images inline: the default "attachment" makes /_next/image
    // responses download when opened directly, and some crawlers and preview
    // fetchers treat that as a non-image.
    contentDispositionType: "inline",
    formats: ["image/avif", "image/webp"],
    // Optimized-image cache lifetime. Storage objects here are immutable-named
    // (uploads get unique keys), so re-validating every 5 minutes just re-ran
    // the optimizer constantly; 31 days is the Next default for a reason.
    minimumCacheTTL: 2678400,
    // Next.js 16: any <Image quality={n}> must be listed here or rendering can warn/fail
    qualities: [75, 80],
    deviceSizes: [400, 640, 750, 828, 1080, 1200, 1600, 1920],
    imageSizes: [32, 48, 64, 96, 128, 256, 384, 400, 800],
    remotePatterns: [
      ...SUPABASE_HOSTS.map((hostname) => ({
        protocol: "https",
        hostname,
      })),
      {
        protocol: "https",
        hostname: FLAGCDN,
      },
      // YouTube poster thumbnails (project media tiles)
      {
        protocol: "https",
        hostname: YT_THUMBS,
      },
      // Ebook cover art, stored beside each PDF (see lib/ebooks.ts). Served
      // through our own optimizer, so those 1 MB PNGs reach the shelf as
      // thumbnail-sized AVIF/WebP.
      {
        protocol: "https",
        hostname: "leuteriorealty.com",
      },
      // Google account avatars (Google Sign-In users' profile photos)
      {
        protocol: "https",
        hostname: "*.googleusercontent.com",
      },
      {
        protocol: "https",
        hostname: "filipinohomes123.s3.ap-southeast-1.amazonaws.com",
      },
      // Agent listing uploads + any other bucket host (virtual-hosted S3 URLs)
      {
        protocol: "https",
        hostname: "**.amazonaws.com",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "*.cloudfront.net",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "aquaproperties.com",
      },
    ],
  },
  async rewrites() {
    // Pretty sitemap-shard URLs (/sitemap-<section>-N.xml) → the paginated
    // route handlers under /api/sitemap. The sitemap INDEX must reference only
    // these rewritten URLs: robots.txt disallows /api, and Google honors
    // robots.txt when fetching sitemaps.
    const sitemaps = ["pages", "projects", "developers", "listings", "events", "news", "gallery", "agent-sites"].map((section) => ({
      source: `/sitemap-${section}-:page(\\d+).xml`,
      destination: `/api/sitemap/${section}/:page`,
    }))
    // The Claude sign-in's discovery files (lib/oauth/server.ts): the OAuth
    // metadata Claude reads to find the sign-in page (RFC 8414, also tried as
    // openid-configuration) and the resource metadata of POST /api/mcp/me
    // (RFC 9728, root and path-based forms).
    const oauth = [
      { source: "/.well-known/oauth-authorization-server", destination: "/api/oauth/metadata" },
      { source: "/.well-known/oauth-authorization-server/:path*", destination: "/api/oauth/metadata" },
      { source: "/.well-known/openid-configuration", destination: "/api/oauth/metadata" },
      { source: "/.well-known/oauth-protected-resource", destination: "/api/oauth/protected-resource" },
      { source: "/.well-known/oauth-protected-resource/:path*", destination: "/api/oauth/protected-resource" },
    ]
    return [...sitemaps, ...oauth]
  },
  async redirects() {
    return [
      // www → apex, permanent. Host canonicalization belongs at the platform
      // layer (Vercel domain settings / Cloudflare), which currently answers
      // with a temporary 307 — this in-repo 308 is the fallback so any request
      // that reaches Next consolidates signals onto the apex host.
      {
        source: "/:path*",
        has: [{ type: "host", value: "www.fhiglobal.ae" }],
        destination: "https://fhiglobal.ae/:path*",
        permanent: true,
      },
      // Developer pages moved from /developers/<slug> to root-level /<slug>.
      // 301 keeps every shared link, bookmark, and indexed URL working; the
      // /developers index itself doesn't match (:slug requires a segment).
      {
        source: "/developers/:slug",
        destination: "/:slug",
        permanent: true,
      },
      // Photo Logo was renamed Ad Branding (2026-11-23, it does videos too) and
      // moved inside Agent Resource the same day.
      {
        source: "/:role(admin|superadmin|agent|teamleader|unitmanager|globalpartner)/:old(photo-logo|ad-branding)",
        destination: "/:role/agent-resource/ad-branding",
        permanent: false,
      },
      // Staff sign-in moved from /login to /staff-login. Temporary redirect keeps
      // existing bookmarks/links working; the target is noindexed either way.
      {
        source: "/login",
        destination: "/staff-login",
        permanent: false,
      },
      // Developer sign-in renamed from /developer-login to /developers-login.
      // Temporary redirect keeps any existing bookmarks working; both are noindexed.
      {
        source: "/developer-login",
        destination: "/developers-login",
        permanent: false,
      },
      // Admin's Developers Login page moved inside the Properties & Developers
      // hub (2026-11-09). Keeps old bookmarks working.
      {
        source: "/:role(admin|superadmin)/developer-logins",
        destination: "/:role/properties/developer-logins",
        permanent: false,
      },
    ]
  },
  async headers() {
    return [
      {
        // Base security headers for every route. This catch-all MUST stay first:
        // when several entries match a path, Next.js applies them in order and the
        // LAST matching value wins per header key — so the noindex overrides below
        // only take effect if this entry comes before them.
        source: "/(.*)",
        headers: SECURITY_HEADERS,
      },
      // Role-prefixed dashboards (replaces the old `/dashboard/*`). `/developer/:path*`
      // matches `/developer` and `/developer/*` but NOT the public `/developers`.
      {
        source: "/dashboard",
        headers: PRIVATE_NOINDEX_HEADERS,
      },
      {
        source: "/superadmin/:path*",
        headers: PRIVATE_NOINDEX_HEADERS,
      },
      {
        source: "/admin/:path*",
        headers: PRIVATE_NOINDEX_HEADERS,
      },
      {
        source: "/teamleader/:path*",
        headers: PRIVATE_NOINDEX_HEADERS,
      },
      {
        source: "/unitmanager/:path*",
        headers: PRIVATE_NOINDEX_HEADERS,
      },
      {
        source: "/agent/:path*",
        headers: PRIVATE_NOINDEX_HEADERS,
      },
      {
        source: "/developer/:path*",
        headers: PRIVATE_NOINDEX_HEADERS,
      },
      {
        source: "/secretary/:path*",
        headers: PRIVATE_NOINDEX_HEADERS,
      },
      {
        source: "/teamsecretary/:path*",
        headers: PRIVATE_NOINDEX_HEADERS,
      },
      {
        source: "/member/:path*",
        headers: PRIVATE_NOINDEX_HEADERS,
      },
      // The editor and global-partner dashboards (app/(users)/editor, /globalpartner) had no header of their
      // own, and /globalpartner is outside proxy.ts's matcher: an anonymous crawler got a 200 shell with no noindex.
      {
        source: "/editor/:path*",
        headers: PRIVATE_NOINDEX_HEADERS,
      },
      {
        source: "/globalpartner/:path*",
        headers: PRIVATE_NOINDEX_HEADERS,
      },
      {
        source: "/merchant/:path*",
        headers: PRIVATE_NOINDEX_HEADERS,
      },
      {
        source: "/api/:path*",
        headers: PRIVATE_NOINDEX_HEADERS,
      },
      {
        source: "/staff-login/:path*",
        headers: PRIVATE_NOINDEX_HEADERS,
      },
      {
        source: "/developers-login/:path*",
        headers: PRIVATE_NOINDEX_HEADERS,
      },
      {
        source: "/register/:path*",
        headers: PRIVATE_NOINDEX_HEADERS,
      },
      {
        source: "/internal/:path*",
        headers: PRIVATE_NOINDEX_HEADERS,
      },
      {
        // The Claude sign-in's consent page.
        source: "/oauth/:path*",
        headers: PRIVATE_NOINDEX_HEADERS,
      },
      {
        // Public owner-document intake links must not be indexed.
        source: "/owner-documents/:path*",
        headers: PRIVATE_NOINDEX_HEADERS,
      },
      {
        // Internal style guide — publicly reachable but not for search.
        source: "/template/:path*",
        headers: PRIVATE_NOINDEX_HEADERS,
      },
    ]
  },
}

export default nextConfig
