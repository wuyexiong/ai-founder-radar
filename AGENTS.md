# AI Founder Radar — Agent Engineering Guidelines ($0 Cloudflare Workers + D1 + Astro 6 + Hono + GitHub Actions)

## Project Overview & Stack
- **Web & Edge Runtime**: **Astro 6 (Hybrid)** + `@astrojs/cloudflare` v13 + **Preact Islands (`client:idle`)** + Tailwind CSS v4 + **Hono** (`src/worker/index.ts` & `src/worker/gateway.ts`), deployed to **Cloudflare Workers Free (`workerd` + Workers Static Assets)** via `wrangler.jsonc`.
- **Database & Mailer**: **Cloudflare D1 Free** (`env.DB` SQLite + `WITHOUT ROWID` `signal_topics` + `rowid`-aligned `signal_fts` FTS5 with CJK bigrams, `local-signals.json` offline fallback) + **Resend Free** (transactional confirmation & post-deploy daily digest).
- **Offline Ingestion & Atomic Publish Pipeline**: **GitHub Actions** (`.github/workflows/radar-cron.yml` + `scripts/sync-radar.ts` -> `scripts/pull-d1-build-snapshot.ts` -> `astro build` -> `wrangler deploy` -> `scripts/mark-static-deployed.ts` -> `scripts/post-deploy-publish.ts` on Node.js 24) handling daily `23:30 PT` (`America/Los_Angeles`, auto-DST: `14:30 PDT` / `15:30 PST` BJT) multi-source scraping, LLM distillation, `opencc-js` (`cn -> twp`) pre-computation, global Cloudflare Zone Purge, IndexNow pings, and Resend digests.
- **Locales**: Symmetric 4-locale architecture (`en`, `zh`, `zh-TW`, `ja`). Never leak CJK characters into `en` copy, metadata, JSON-LD, Markdown Twins (`.md`), `llms*.txt`, or shared route skeletons.

## Verification Commands
- Generate Worker & Runtime Types: `npm run cf-typegen`
- Astro & TypeScript Check: `npm run typecheck` (`astro check && tsc --noEmit`)
- Full Unit Tests: `TMPDIR=/tmp node --import tsx --test tests/*.test.ts` (or `npm test`)
- Snapshot & Production Build: `npm run sync:d1-snapshot && npm run build` (`astro build && test ! -d dist/client/server`)
- Local `workerd` Preview: `npm run preview` (`wrangler dev --config dist/server/wrangler.json`)

---

## Six Golden Rules for $0 Operations (CRITICAL — Always Active)

Cloudflare Workers Free (`10ms CPU / invocation`, `128 MB memory`, `100,000 dynamic Worker requests/day`, `20,000 static files`, `50 subrequests / invocation`), Cloudflare D1 Free (`5 GB storage`, `5,000,000 rows read/day`, `100,000 rows written/day`), Resend Free (`100 emails/day`, `3,000/month`), and GitHub Actions have strict hard limits. Enforce all 6 rules on every code, route, database, and CI change:

### 1. Strict `10ms CPU` & `128 MB Memory` Front-Store / Back-Factory Separation
- **Heavy Compute Runs Strictly Offline in GitHub Actions**: Multi-source HTML/XML parsing, LLM commercial distillation, `opencc-js` (`cn -> twp`) dictionary initialization, and batch email generation MUST execute only in offline CLI scripts (`scripts/sync-radar.ts` & `scripts/post-deploy-publish.ts`), NEVER inside `workerd` HTTP handlers.
- **Zero Dynamic Image Rendering in Workers**: Never import `next/og`, `@vercel/og`, `satori`, `resvg`, or `sharp` in Web/Worker code (`imageService: "passthrough"` in `astro.config.mjs`). Serve pre-rendered brand OG cards (`public/og-card-*.png`) and icons (`public/apple-icon.png`, `public/icon.svg`) via **Workers Static Assets** (`< 0.1ms` streaming in `/og/*`).
- **Zero Forbidden Heavy Modules in Worker Bundle**: Read pre-persisted `translations_json` and `summary_translations_json` from D1 / `local-signals.json`, using `src/lib/zh-tw-light.ts` (`< 0.05ms` static map) only as a lightweight fallback. Verify `dist/server/` contains zero `opencc`, `satori`, `resvg`, `sharp`, `postgres`, `drizzle-orm`, or `vinext` modules after build changes.

### 2. Tiered Static/Dynamic Rendering & Edge Caching (Never Use Workers KV for Sessions or Page Caching)
- **Workers Static Assets (`0` Worker Quota, `0ms` Worker CPU)**: Pre-render active hot pages (`/[locale]`, `/[locale]/about`, `/[locale]/privacy`, and non-empty `/[locale]/topic/[tag]` & `/[locale]/source/[platform]` Hubs) + `/_astro/*` Preact island bundles into `dist/client/` (`< 220` total static files, `html_handling: "drop-trailing-slash"`, `not_found_handling: "none"`, `session: false` in `astro.config.mjs`). **NEVER set global `run_worker_first: ["/*"]`**.
- **Dual-Layer Security Headers Without `Cache-Control` Collision**: `public/_headers` `/*` declares ONLY the 6 security headers (NO `Cache-Control`, preventing comma-joined header collisions with `/_astro/*` `immutable`), while `src/worker/gateway.ts` decorates all dynamic Worker responses via `src/lib/security-headers.ts`.
- **Workers Cache API (`caches.default`) + Anti-Poisoning Guards**:
  - **NEVER store HTML/JSON caches in Workers KV**. Use `caches.default` + HTTP `Cache-Control` / `CDN-Cache-Control` headers (`src/lib/edge-cache.ts` + `src/worker/gateway.ts`).
  - **30-Day Edge Cache (`s-maxage=2592000, stale-while-revalidate=2592000`)**: Dynamic SSR Signal detail pages (`/[locale]/signal/[id]`, including `308` legacy short-link redirects), explicit Markdown Twins (`/[locale]/signal/[id].md`, `/md/[...slug]`), daily archives (`/[locale]/daily/[date]`), and `/og/*`.
  - **`Accept: text/markdown` Content-Negotiation Isolation**: Store internally in `caches.default` under `?__afr_rep=md` (30d), and serve externally with **`Cache-Control: private, no-cache` + `CDN-Cache-Control: no-store` + `Vary: Accept, Accept-Encoding`** so free-tier outer CDN never cross-poisons HTML vs Markdown.
  - **Degraded Fallback Guard**: On transient D1 errors, return `503 (no-store)` or attach `X-Radar-Degraded: 1` (stripped at edge, skipping `caches.default.put` and forcing `private, no-store`).
- **Decoupled Purge Budget**: Global 300+ PoP Cloudflare Zone Purge runs directly in GitHub Actions (`scripts/post-deploy-publish.ts`), while Worker `/api/revalidate` clears only local dynamic `caches.default` keys within `maxSubrequests <= 45`.

### 3. Cloudflare D1 Integrity, `rowid` O(1) FTS5 Sync & Orthogonal UTC Timestamps
- **Never Use `INSERT OR REPLACE` on `signal_items`**: Use `ON CONFLICT(id)` for migrations and `ON CONFLICT(source_url) DO UPDATE` for daily sync so `signal_items.rowid` never changes. Sync `signal_fts` strictly by O(1) integer primary key (`DELETE FROM signal_fts WHERE rowid = (SELECT rowid FROM signal_items WHERE ...)` + `JOIN signal_items s ON s.rowid = signal_fts.rowid`), never scanning `UNINDEXED` `signal_id`.
- **D1 Statement & JSON Limits**: Keep bound parameters `<= 100` per statement, `<= 40` statements per `d1.batch()`, and `CHECK (json_valid(...))` on all JSON columns.
- **UTC ISO-8601 Timestamps & Orthogonal `daily_stats` State**: Declare all timestamp defaults as `strftime('%Y-%m-%dT%H:%M:%fZ', 'now')` so ASCII byte-order sliding-window IP rate limits (`>=`) remain exact. Keep `daily_stats.updated_at` (content change), `us_night_checked_at` (23:30 PT primary completion marker, schema-compatible), and `static_deployed_at` (SSG deployed) strictly orthogonal.

### 4. Narrow-Column Indexed Queries, 5-in-1 `DB.batch` & Island Payload Trimming
- Every SQL `WHERE` / `ORDER BY` clause MUST hit a `(date_key DESC, score DESC)` composite index, `WITHOUT ROWID` `signal_topics` PK, `signal_fts` inverted index, or `signal_items_indexable_covering_idx` (`USING COVERING INDEX` on Sitemap shards — zero `USE TEMP B-TREE` and zero table lookups).
- Project single-locale `json_extract(translations_json, ...)` + `topics_json` on runtime reads, batch signal detail queries into a single 5-in-1 `env.DB.batch([...])` (1 RTT), keep all links free of automatic prefetching, and pass trimmed single-locale props + explicit server-resolved `turnstileSiteKey` props into `client:idle` Preact Islands.

### 5. Edge Fast-Reject, SEO/GEO Lossless Inheritance & Turnstile Anti-Abuse
- Reject scanner paths (`/wp-admin`, `/.env`, `/*.php`), invalid locale prefixes, empty Hubs (`/[locale]/topic/[tag]` & `/[locale]/source/[platform]` falling through Static Assets), and stale `/_astro/*` chunks (`404` with `max-age=60, s-maxage=60` + `X-Robots-Tag: noindex`) at `< 0.05ms` in `src/worker/gateway.ts`.
- Preserve `308` permanent redirects on `/[locale]/signal/sig-<hash>`, AI crawler `public/robots.txt` allowlists, 4-locale `llms.txt` / `llms-full.txt`, and `.md` twins.
- Protect `/api/newsletter/subscribe` and `/api/feedback` with async Web Crypto `SHA-256` IP hashing, memory + D1 ISO-8601 sliding-window rate limits, honeypots, and `TURNSTILE_SECRET_KEY` server-side Siteverify (`src/lib/turnstile.ts`).

### 6. Proactive Free-Tier Quota Impact Disclosure
- Whenever introducing or modifying a route, Cron Trigger (`triggers.crons`), scraper, or API handler, explicitly state which free-tier meters it consumes (**Dynamic Worker Requests / 100K day**, **Worker CPU ms / 10ms cap**, **D1 Rows Read / 5M day & Written / 100K day**, **Static Assets count / 20K cap**, **Worker Subrequests / 50 req**, **Resend Emails / 100 day**) and its estimated daily volume.
