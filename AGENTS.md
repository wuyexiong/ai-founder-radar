# AI Founder Radar — Agent Engineering Guidelines ($0 Cloudflare Workers + D1 + Astro 6 + Hono + GitHub Actions)

## Project Overview & Stack
- **Web & Edge Runtime**: **Astro 6 (Hybrid)** + `@astrojs/cloudflare` v13 + **Preact Islands (`client:idle`)** + Tailwind CSS v4 + **Hono** (`src/worker/index.ts` & `src/worker/gateway/*`), deployed to **Cloudflare Workers Free (`workerd` + Workers Static Assets)** via `wrangler.jsonc`.
- **Database & Mailer**: **Cloudflare D1 Free** (`env.DB` SQLite + `WITHOUT ROWID` `signal_topics` + `rowid`-aligned `signal_fts` FTS5 with CJK bigrams, `local-signals.json` offline fallback) + **Resend Free** (transactional confirmation & post-deploy daily digest).
- **Offline Ingestion & Atomic Publish Pipeline**: **GitHub Actions** (`.github/workflows/radar-cron.yml` + `scripts/sync-radar.ts` -> `scripts/pull-d1-build-snapshot.ts` -> `astro build` -> `wrangler deploy` -> `scripts/mark-static-deployed.ts` -> `scripts/post-deploy-publish.ts` on Node.js 24) handling daily `23:30 PT` (`America/Los_Angeles`, auto-DST: `14:30 PDT` / `15:30 PST` BJT) multi-source scraping, LLM distillation, `opencc-js` (`cn -> twp`) pre-computation, global Cloudflare Zone Purge, IndexNow pings, and Resend digests.
- **Locales**: Symmetric 4-locale architecture (`en`, `zh`, `zh-TW`, `ja`). Never leak CJK characters into `en` copy, metadata, JSON-LD, Markdown Twins (`.md`), `llms*.txt`, or shared route skeletons.

## Verification Commands
- Fast Architecture & Golden-Rules Gate (`< 0.5s`, run after every edit): `npm run check:arch`
- Targeted Domain Unit Test (`< 1s`, prefer over full suite during iteration): `npm run test:unit -- tests/<domain>.test.ts` (see `tests/AGENTS.md`)
- Astro & TypeScript Check: `npm run typecheck` (`astro check && tsc --noEmit`)
- Generate Worker & Runtime Types: `npm run cf-typegen`
- Full Unit Tests (pre-release / cross-cutting verification): `TMPDIR=/tmp npm test`
- Snapshot & Production Build: `npm run sync:d1-snapshot && npm run build` (`astro build && test ! -d dist/client/server`)
- Local `workerd` Preview: `npm run preview` (`wrangler dev --config dist/server/wrangler.json --persist-to .wrangler/state`)

---

## Low-Context Navigation Map (Read Only the Target Submodule)

To minimize context/token usage while preserving 100% quality:
1. **Jump Directly via Table Below**: Every domain is decomposed into `< 550`-line single-read-window submodules behind thin re-export facades (no `index.ts` inside sibling folders; never import back from parent barrels; keep new/edited modules `<= 550` lines).
2. **Load Deep Runbooks On Demand**: Activate `.agents/skills/radar-collectors`, `radar-d1-and-edge-cache`, `radar-i18n-and-islands`, or `radar-offline-ops` only when working in that subsystem.
3. **Verify Narrowly, Guard Globally**: Run the mapped domain test + `npm run check:arch` instead of scanning unrelated files.

| Feature Domain | Direct Implementation Module(s) (`<= 550` lines each) | Targeted Test (`npm run test:unit -- ...`) |
| :--- | :--- | :--- |
| **Data Collectors (14 Sources)** | `src/lib/collectors/providers/{hackernews,producthunt,producthunt-parser,github,reddit,indiehackers,trustmrr,trustmrr-parser,appstore,appstore-parser,acquire,empireflippers,microns,skool,shopifyapps,apify}.ts`, `shared/{http-ssrf,html-text,scan-counter}.ts` | `tests/collectors.test.ts`, `tests/p0-p1-channels-expansion.test.ts` |
| **URL Identity & Growth Milestones** | `src/lib/collectors/url/{product-identity,cross-source-merge,milestone-history}.ts` | `tests/url-canonical-and-milestones.test.ts` |
| **AI Distiller & Strict Revenue** | `src/lib/ai-distiller/{prompts,llm-clients,distill-pipeline,dossier-distiller,weekly-editorial,types-and-guards}.ts` | `tests/ai-distiller.test.ts`, `tests/card-p1-p2.test.ts` |
| **D1 Signals Repo (Board / Daily / Hubs)** | `src/lib/signals-repo/{board-queries,daily-queries,hub-queries,balancing,row-mappers,runtime-cache,fallback}.ts` | `tests/cloudflare-migration.test.ts`, `tests/worker-prod-hardening.test.ts` |
| **D1 Signal Detail (5-in-1) & Search / Sitemaps** | `src/lib/signals-repo/{detail-queries,search-queries,sitemap-queries,client-payload,types}.ts` | `tests/signal-detail-dossier.test.ts`, `tests/wave-b-search-og-saved.test.ts` |
| **Signal Dossier, Vitals & ROI Calc** | `src/lib/signal-dossier/{extractors,feasibility,vitals,localized-dossier,calculator-and-prompt,resolve-dossier}.ts`, `src/components/islands/SignalDecisionTools.tsx` | `tests/signal-detail-dossier.test.ts`, `tests/seo-geo-dossier-upgrade.test.ts` |
| **Weekly Verified Revenue Reports** | `src/lib/revenue-report/{iso-week-and-parser,ranking-and-aggregation,editorial-and-faq,valuation-and-hydration,markdown-twin,queries}.ts`, `src/components/astro/WeeklyRevenueReportPage.astro`, `src/components/islands/WeeklyRevenueTableIsland.tsx` | `tests/weekly-revenue-report.test.ts` |
| **Hono Gateway, Fast-Reject & Edge Cache** | `src/worker/gateway/{fast-reject-and-redirects,locale-route-guards,edge-cache-pipeline,app,types-and-headers}.ts`, `src/lib/edge-cache.ts` | `tests/seo-and-routing.test.ts`, `tests/worker-prod-hardening.test.ts` |
| **Hono `/api/*` Routes** | `src/worker/routes/api/{signals-and-search,newsletter,newsletter-store,newsletter-html,feedback,submissions,ops-and-revalidate,shared}.ts` | `tests/newsletter.test.ts`, `tests/feedback.test.ts`, `tests/product-submissions.test.ts` |
| **Newsletter & Resend Delivery** | `src/lib/newsletter/{types-and-tokens,confirmation-email,digest-email,resend-delivery}.ts`, `src/components/islands/NewsletterCard.tsx` | `tests/newsletter.test.ts` |
| **Board Filter Island & Saved Vault** | `src/components/islands/BoardFilterIsland.tsx`, `src/components/islands/board/{filter-counts,use-board-data,use-board-view-sync,BoardControlsToolbar,BoardPlatformBar,SavedVaultToolbar,BoardSignalStream}.tsx`, `src/lib/saved-portability.ts` | `tests/radar-view-state.test.ts`, `tests/wave-b-search-og-saved.test.ts` |
| **Signal Card & Header Controls** | `src/components/islands/{SignalCard,SignalCardIcons,HeaderControls}.tsx`, `src/lib/signal-meta.ts`, `src/components/astro/{RadarBoardPage,Header,Sidebar}.astro` | `tests/card-p0.test.ts`, `tests/card-p1-p2.test.ts` |
| **X Share Studio & Canvas Card** | `src/lib/x-share/{types-and-weighting,extractors-and-context,post-templates,copy-builders}.ts`, `src/lib/x-card-canvas.ts`, `src/components/islands/XShareModal.tsx` | `tests/x-share.test.ts` |
| **SEO Metadata, JSON-LD & Taxonomies** | `src/lib/seo/{board-and-static-seo,signal-detail-seo,signal-detail-json-ld,hub-seo,weekly-revenue-seo,types-and-helpers}.ts`, `src/lib/seo-taxonomy/{topic-copy,topic-definitions,sources,matchers-and-helpers}.ts`, `src/lib/sitemaps.ts` | `tests/seo-and-routing.test.ts`, `tests/seo-geo-step1-step2.test.ts` |
| **RSS, `llms*.txt` & Markdown Twins** | `src/lib/feeds/{rss-xml,llms-txt,llms-full-txt,signal-markdown-twin,hub-markdown-twin,shared}.ts`, `src/worker/routes/{feeds,markdown}.ts` | `tests/wave-a-growth.test.ts`, `tests/worker-prod-hardening.test.ts` |
| **4-Locale Dictionaries & Copy** | `src/i18n/domains/{nav-and-layout,board-and-filters,card-and-lenses,sidebar-and-newsletter,modals-and-share,hubs-and-archives}.ts`, `src/i18n/docs/{about,privacy,submit}.ts`, `src/i18n/{island-copy,signal-detail-copy,weekly-report-copy}.ts` | `tests/arch-golden-rules.test.ts`, `tests/card-p0.test.ts` |
| **Offline Sync, Snapshot & Post-Deploy** | `scripts/sync-radar.ts`, `scripts/sync/{daily-pipeline,daily-collect,daily-persist,backfill-metadata,backfill-translations,backfill-dossiers,shared}.ts`, `scripts/{pull-d1-build-snapshot,post-deploy-publish,mark-static-deployed}.ts` | `tests/sync-health.test.ts`, `tests/deploy-web-and-post-publish.test.ts` |
| **Production Ops Audit & Local D1 Sync** | `scripts/ops-check.ts`, `scripts/ops/{traffic-checks,d1-and-sync-checks,types-and-http,runner}.ts`, `scripts/sync-local-d1-from-remote.ts` | `tests/ops-check.test.ts`, `tests/local-dev-sync-and-stability.test.ts` |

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
  - **NEVER store HTML/JSON caches in Workers KV**. Use `caches.default` + HTTP `Cache-Control` / `CDN-Cache-Control` headers (`src/lib/edge-cache.ts` + `src/worker/gateway/*`).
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
- Reject scanner paths (`/wp-admin`, `/.env`, `/*.php`), invalid locale prefixes, empty Hubs (`/[locale]/topic/[tag]` & `/[locale]/source/[platform]` falling through Static Assets), and stale `/_astro/*` chunks (`404` with `max-age=60, s-maxage=60` + `X-Robots-Tag: noindex`) at `< 0.05ms` in `src/worker/gateway/*`.
- Preserve `308` permanent redirects on `/[locale]/signal/sig-<hash>`, AI crawler `public/robots.txt` allowlists, 4-locale `llms.txt` / `llms-full.txt`, and `.md` twins.
- Protect `/api/newsletter/subscribe` and `/api/feedback` with async Web Crypto `SHA-256` IP hashing, memory + D1 ISO-8601 sliding-window rate limits, honeypots, and `TURNSTILE_SECRET_KEY` server-side Siteverify (`src/lib/turnstile.ts`).

### 6. Proactive Free-Tier Quota Impact Disclosure
- Whenever introducing or modifying a route, Cron Trigger (`triggers.crons`), scraper, or API handler, explicitly state which free-tier meters it consumes (**Dynamic Worker Requests / 100K day**, **Worker CPU ms / 10ms cap**, **D1 Rows Read / 5M day & Written / 100K day**, **Static Assets count / 20K cap**, **Worker Subrequests / 50 req**, **Resend Emails / 100 day**) and its estimated daily volume.
