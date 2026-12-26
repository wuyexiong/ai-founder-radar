---
name: radar-d1-and-edge-cache
description: >-
  Cloudflare D1 SQL query architecture (`src/lib/signals-repo/**`), FTS5 `rowid`
  sync, Hono Worker gateway (`src/worker/**`), `caches.default` anti-poisoning,
  and $0 free-tier quota guardrails. Use whenever modifying D1 queries, schema
  migrations, edge caching, API routes, or Hono gateway middleware.
---

# D1 Repository & Edge Cache Guide (`src/lib/signals-repo/` & `src/worker/`)

## 1. Exact File Map

- **D1 Signals Repository** (`src/lib/signals-repo/` + `src/lib/signals-repo.ts` facade):
  - `types.ts`: `RadarPagePayload`, `RawSignalRecord`, `HubContext`, query limits (`365` archive dates, `5000` sitemap limit)
  - `runtime-cache.ts`: `preferReadReplica: true` read session resolver, bounded isolate memory caches, `corpus_meta` snapshot checks
  - `row-mappers.ts`: Single-locale `json_extract(translations_json, ...)` SQL projection & zero-CJK EN guards
  - `balancing.ts`: 8-platform floors/soft caps, US/JP App Store split, 4-category diversity sampler
  - `board-queries.ts`: `getRadarPayload` (4-in-1 D1 batch + SSG build snapshot hydration)
  - `daily-queries.ts`: `resolveDailyArchivePayload` (`/[locale]/daily/[date]` 4-in-1 batch, `not_found` vs `degraded`)
  - `hub-queries.ts`: `getTopicHubPayload` (`WITHOUT ROWID` `signal_topics` PK), `getSourceHubPayload`, `getSeoHubIndex`
  - `detail-queries.ts`: `resolveSignalDetailPayload` (5-in-1 `DB.batch` in 1 RTT + legacy `sig-<hash>` 308 resolution + peer benchmarks)
  - `search-queries.ts`: Two-stage `CROSS JOIN` `bm25(signal_fts)` FTS5 search + bounded IP rate limit
  - `sitemap-queries.ts`: `USING COVERING INDEX` (`signal_items_indexable_covering_idx`) shard queries
  - `fallback.ts`: Lazy dynamic `import("@/lib/local-fallback-dataset")` degraded/offline fallback
  - `client-payload.ts`: `trimRadarPayloadForClient` & `trimSignalDetailPayloadForClient`
- **Hono Worker Gateway & API Routes** (`src/worker/`):
  - `index.ts`: Lazy Astro SSR entrypoint loader & scheduled cron watchdog hook
  - `gateway/` (re-exported via `gateway.ts`):
    - `types-and-headers.ts`: Security headers & `< 0.05ms` fast 404/405/307 builders
    - `fast-reject-and-redirects.ts`: Scanner reject, stale `/_astro/*` 60s 404, locale-negotiated 307s, `/sitemaps/*`, `/md/*`, `/og/*` guards
    - `locale-route-guards.ts`: `/[locale]?date=` 308, empty Topic/Source Hub fast-404s, `/[locale]/daily/*` & `/[locale]/reports/*` guards
    - `edge-cache-pipeline.ts`: `?__afr_rep=md` isolation, `.md` twins, legacy `sig-<hash>` 308 short-circuiting
    - `app.ts`: `createHonoApp`, `caches.default` HIT/MISS pipeline, `HEAD` stream cancel, `X-Radar-Degraded: 1` anti-poisoning
  - `routes/api/` (re-exported via `routes/api.ts`): `shared.ts`, `signals-and-search.ts`, `newsletter.ts`, `newsletter-store.ts`, `newsletter-html.ts`, `feedback.ts`, `submissions.ts`, `ops-and-revalidate.ts`
  - `routes/feeds.ts`, `routes/markdown.ts`, `routes/og.ts`

## 2. Critical Invariants ($0 Cloudflare Free Tier)

1. **`rowid` Preservation & O(1) `signal_fts` Sync**:
   - NEVER run `INSERT OR REPLACE INTO signal_items`. Always use `ON CONFLICT(id)` or `ON CONFLICT(source_url) DO UPDATE`.
   - Sync `signal_fts` strictly by integer `rowid` (`WHERE rowid = (SELECT rowid FROM signal_items WHERE ...)`), NEVER `WHERE signal_id = ?`.
2. **Indexed & Bounded Queries**:
   - Bound params `<= 100` per statement, `<= 40` statements per `d1.batch()`, `CHECK (json_valid(...))` on JSON columns.
   - Zero `USE TEMP B-TREE` on hot queries; sitemap shards MUST keep covering index plan.
3. **Edge Cache Anti-Poisoning**:
   - Never use Workers KV for page/session caching.
   - `Accept: text/markdown` uses internal cache key `?__afr_rep=md` (30d) + external `Cache-Control: private, no-cache`, `CDN-Cache-Control: no-store`, `Vary: Accept, Accept-Encoding`.
   - On D1 error, return `503 (no-store)` or attach `X-Radar-Degraded: 1` (skips `caches.default.put` and forces `private, no-store`).
4. **Proactive Quota Disclosure**: Any route/query/cron change MUST state impact on Dynamic Worker Requests (`/100K day`), CPU (`<10ms`), D1 Rows Read (`/5M day`) & Written (`/100K day`), Static Assets (`/20K`), Subrequests (`/50 req`), and Resend Emails (`/100 day`).

## 3. Targeted Verification (< 1.5s)

```bash
npm run test:unit -- tests/cloudflare-migration.test.ts tests/worker-prod-hardening.test.ts tests/arch-golden-rules.test.ts
```
