# AI Founder Radar — Agent Engineering Guidelines ($0 Cloudflare + Supabase + GitHub Actions)

## Project Overview & Stack
- **Web & Edge Runtime**: `vinext` (Next.js App Router API surface on Vite 8) + React 19 + TypeScript + Tailwind CSS v4, deployed to **Cloudflare Workers Free (`workerd` + Workers Static Assets)** via `wrangler.jsonc` & `worker/index.ts`.
- **Database & Mailer**: Drizzle ORM + **Cloudflare Hyperdrive Free** (`env.HYPERDRIVE` pooling over IPv6 to **Supabase PostgreSQL Free** Direct port `5432`, `local-signals.json` offline fallback) + **Resend Free** (transactional confirmation & daily digest).
- **Offline Ingestion Pipeline**: **GitHub Actions** (`.github/workflows/radar-cron.yml` + `scripts/sync-radar.ts` on Node.js 24) handling twice-daily multi-source scraping, LLM distillation, `opencc-js` (`cn -> twp`) pre-computation, IndexNow pings, and targeted cache invalidation.
- **Locales**: Symmetric 4-locale architecture (`en`, `zh`, `zh-TW`, `ja`). Never leak CJK characters into `en` copy, metadata, JSON-LD, Markdown Twins (`.md`), `llms*.txt`, or shared route skeletons.

## Verification Commands
- Generate Worker & Runtime Types: `npm run cf-typegen`
- Typecheck: `./node_modules/.bin/tsc --noEmit` (or `npm run typecheck`)
- Full Unit Tests: `TMPDIR=/tmp node --import tsx --test tests/*.test.ts` (or `npm test`)
- Production Worker Build: `TMPDIR=/tmp ./node_modules/.bin/vite build` (or `npm run build`)
- Local `workerd` Preview: `npm run preview` (`wrangler dev --config dist/server/wrangler.json`)

---

## Six Golden Rules for $0 Operations (CRITICAL — Always Active)

Cloudflare Workers Free (`10ms CPU / invocation`, `128 MB memory`, `100,000 dynamic Worker requests/day`, `20,000 static files`), Supabase Free (`500 MB DB`, `5 GB Egress/month`), Resend Free (`100 emails/day`, `3,000/month`), and GitHub Actions have strict hard limits. Enforce all 6 rules on every code, route, database, and CI change:

### 1. Strict `10ms CPU` & `128 MB Memory` Front-Store / Back-Factory Separation
- **Heavy Compute Runs Strictly Offline in GitHub Actions**: Multi-source HTML/XML parsing, LLM commercial distillation, `opencc-js` (`cn -> twp`) dictionary initialization, and batch email generation MUST execute only in offline CLI scripts (`scripts/sync-radar.ts`), NEVER inside `workerd` HTTP handlers.
- **Zero Dynamic Image Rendering in Workers**: Never import `next/og`, `@vercel/og`, `satori`, `resvg`, or `sharp` in Web/Worker code (a single Satori/Resvg render consumes ~1,200ms CPU and triggers Cloudflare `Error 1102`). Serve pre-rendered brand OG cards (`public/og-card-*.png`) and icons (`public/apple-icon.png`, `public/icon.svg`) via **Workers Static Assets** (`< 0.1ms` fallback in `/og/[...slug]`).
- **Zero `opencc-js` in Worker Bundle**: Read pre-persisted `translations["zh-TW"]` and `summaryTranslations["zh-TW"]` from Supabase / `local-signals.json`, using `src/lib/zh-tw-light.ts` (`< 0.05ms` static map) only as a lightweight fallback. Verify `dist/server/**/*.js` contains zero `opencc`, `satori`, or `resvg` modules after build changes.

### 2. Tiered Storage & Edge Caching (Never Use Workers KV for Page Caching)
- **Workers Static Assets (`0` Worker Quota)**: Serve all client JS/CSS bundles (`/_next/static/*`), icons, OG cards, and static verification files directly from `dist/client` via Workers Static Assets (`html_handling: "none"`, `not_found_handling: "none"`). **NEVER set global `run_worker_first: ["/*"]`**, and keep total static files well under the `20,000` free-tier limit.
- **Workers Cache / Cache API (`caches.default`) + Standard `Cache-Control` / `CDN-Cache-Control`**:
  - **NEVER store HTML/RSC page caches in Workers KV** (Workers KV Free allows only `1,000 writes/day`). Use `caches.default` + HTTP `Cache-Control` / `CDN-Cache-Control` headers (`src/lib/edge-cache.ts` + `worker/index.ts`), reserving R2 for future object blobs and KV strictly for low-write config if ever needed.
  - **30-Day Edge Cache (`s-maxage=2592000, stale-while-revalidate=2592000`)**: Signal detail pages (`/[locale]/signal/[id]`, including `308` legacy short-link redirects), Markdown Twins (`/[locale]/signal/[id].md`, `/md/[...slug]`), daily archives (`/[locale]/daily/[date]`), `/about`, `/privacy`, and `/og/*`.
  - **12-Hour Edge Cache (`s-maxage=43200, stale-while-revalidate=86400`)**: Localized homepages (`/[locale]`), Topic Hubs (`topic/[tag]`), Source Hubs (`source/[platform]`), Sitemaps (`/sitemap.xml`, `/sitemaps/*.xml`), RSS feeds (`/[locale]/feed.xml`), and `llms*.txt`.
- **Targeted Purge Only**: On `radar:sync` completion, `/api/revalidate` purges only affected homepages, `dateKey` / `previousDateKey` archives, touched `topic` / `source` hubs, sitemaps, feeds, and `llms*.txt` from `caches.default` (plus optional batched `<= 30` URL calls to Cloudflare Zone Purge API when `CF_ZONE_ID` + `CF_CACHE_PURGE_TOKEN` are set). Never mass-purge archival `/[locale]/signal/[id]` pages.

### 3. Per-Request `workerd` TCP Lifecycle & Cloudflare Hyperdrive (Zero Cross-Request Socket Reuse)
- **Forbid `globalThis` Socket Pooling in `workerd`**: Reusing a `postgres()` TCP socket or `keep_alive` timer across different Worker requests triggers `Error: Cannot perform I/O on behalf of a different request`.
- **Hyperdrive + Streaming-Safe Request Scope**: Wrap every Worker `fetch` and `scheduled` execution in `runWithRequestScope` (`src/db/index.ts`), passing `env.HYPERDRIVE?.connectionString` (keep Hyperdrive SQL query cache `disabled: true` so `/api/revalidate` reads fresh rows immediately, and keep `prepare: true` default on Hyperdrive). Release per-request `postgres()` clients only after any streaming `Response` `ReadableStream` flushes/cancels via `ctx.waitUntil(client.end({ timeout: 1 }))`. Never share in-flight I/O Promises across concurrent Worker requests.

### 4. Narrow-Column Indexed Queries & Client Payload Trimming (`5 GB` Supabase Egress Guard)
- Every SQL `WHERE` / `ORDER BY` clause MUST hit an index (`signal_items_date_score_idx`, primary keys, or indexed platform/date columns — zero full-table scans on user requests).
- Project narrow scalar columns (skipping bulky 4-locale `translations` JSONB) on wide Sitemap (`SITEMAP_SIGNALS_LIMIT`) and Hub (`HUB_SCAN_WINDOW_LIMIT`) scans.
- Always set `prefetch={false}` on `<Link>` components across dense cards, tables, date pickers, and hub directories, and trim props crossing `"use client"` boundaries (`trimRadarPayloadForClient` / `trimSignalDetailPayloadForClient`).

### 5. Edge Fast-Reject, SEO/GEO Lossless Inheritance & Turnstile Anti-Abuse
- **Never Set `dynamicParams = false` on `[locale]/layout.tsx`**: Parent layout `dynamicParams = false` blocks dynamic child routes (`signal/[id]`, `daily/[date]`) and breaks Google-indexed legacy short URLs (`/en/signal/sig-<hash>`). Instead, reject invalid locale prefixes and scanner paths (`/wp-admin`, `/.env`, `/*.php`) with fast `404`s right in `src/middleware.ts`, while keeping `dynamicParams = false` only on leaf closed-enum pages (`topic/[tag]`, `source/[platform]`).
- **Preserve 308 Redirects & GEO Surfaces**: Any `/[locale]/signal/sig-<hash>` short link MUST resolve from DB/corpus and `308` permanent-redirect to `/[locale]/signal/<semantic-slug>-sig-<hash>`. Preserve AI crawler `robots.ts` allowlists, 4-locale `llms.txt` / `llms-full.txt`, and `.md` twins (`Accept: text/markdown` + explicit `.md`).
- **Public Write Protection**: Keep memory + hashed-IP DB sliding-window rate limits, honeypot fields, `AbortSignal.timeout`, and optional `TURNSTILE_SECRET_KEY` server-side Siteverify (`src/lib/turnstile.ts`) on `/api/newsletter/subscribe` and `/api/feedback` to protect Resend's 100/day free email cap.

### 6. Proactive Free-Tier Quota Impact Disclosure
- Whenever introducing or modifying a route, Cron Trigger (`triggers.crons`), scraper, or API handler, explicitly state which free-tier meters it consumes (**Dynamic Worker Requests / 100K day**, **Worker CPU ms / 10ms cap**, **Hyperdrive Queries / 100K day**, **Static Assets count / 20K cap**, **Supabase DB Egress / 5GB mo**, **Resend Emails / 100 day**) and its estimated daily volume.
