---
name: radar-offline-ops
description: >-
  Offline GitHub Actions ingestion pipeline (`scripts/sync-radar.ts`,
  `scripts/sync/**`), D1 snapshot build, post-deploy Zone Purge / IndexNow /
  Resend digest (`scripts/post-deploy-publish.ts`), and production health checks
  (`scripts/ops-check.ts`, `scripts/ops/**`). Use whenever editing or running
  CLI sync, backfills, CI workflows, or production diagnostics.
---

# Offline Ingestion, Atomic Publish & Ops CLI Guide (`scripts/`)

## 1. Atomic Daily Publish Pipeline (`23:30 PT` in `.github/workflows/radar-cron.yml`)

1. **`scripts/sync-radar.ts`** (orchestrates `scripts/sync/*`):
   - `sync/daily-pipeline.ts`: Idempotency lock (`--skip-if-synced`), LLM distillation (`src/lib/ai-distiller/*`), `>= 6.3` score filter
   - `sync/daily-collect.ts`: 14-source scrape, 30d/sticky D1 dedup & `#milestone-*` detection
   - `sync/daily-persist.ts`: `ON CONFLICT(source_url)` batch D1 upsert + `rowid` `signal_fts` sync + `signal_dossiers` + orthogonal `daily_stats` (`updated_at`, `us_night_checked_at`) + `corpus_meta` + weekly reports (`src/lib/weekly-report-sync.ts`)
   - `sync/backfill-metadata.ts`: `--backfill-metadata`
   - `sync/backfill-translations.ts`: `--backfill-only` (rolling 7d & historical 4-locale OpenCC/LLM backfill)
   - `sync/backfill-dossiers.ts`: `--backfill-dossier` (`--limit=`, `--min-score=`)
   - `sync/shared.ts`: CLI flags, credential redaction, `.cache/sync-outcome.json`
2. **`scripts/pull-d1-build-snapshot.ts`** (`npm run sync:d1-snapshot`):
   - Pulls active signals, hubs, archive dates, and weekly reports from D1 into `.cache/build-snapshot.json` (`virtual:afr-build-snapshot`) so Astro SSG builds Static Assets with `0` runtime D1 queries.
3. **`npm run build` & `wrangler deploy`**:
   - Builds `dist/client/` (`< 220` static files) + `dist/server/` (`test ! -d dist/client/server`).
4. **`scripts/mark-static-deployed.ts`**:
   - Updates `daily_stats.static_deployed_at` (strictly orthogonal to `updated_at` and `us_night_checked_at`).
5. **`scripts/post-deploy-publish.ts`**:
   - Verifies live dynamic `/en/daily/:date`, runs global Cloudflare Zone Purge, pings IndexNow, calls `/api/revalidate` (`<= 45` subrequests), and dispatches Resend daily/weekly digests (`--web-only` skips email broadcast on code-only deploys).

## 2. Operations & Local Dev Helpers

- **Production Health Audit** (`npm run ops:check` -> `scripts/ops-check.ts` + `scripts/ops/*`):
  - `ops/types-and-http.ts`: Cloudflare REST/GraphQL helpers & `FREE_TIER_LIMITS`
  - `ops/traffic-checks.ts`: Zone 48h cache ratio, Worker invocations/CPU, RUM human vs bot analytics
  - `ops/d1-and-sync-checks.ts`: D1 table counts, `signal_fts` `rowid` drift audit, `sync_runs` zero-source streak check
  - `ops/runner.ts`: CLI arg parser (`--section=`, `--json`) & report formatter
- **Remote-to-Local D1 Mirror**: `npm run sync:local-from-prod` / `npm run sync:local-from-prod:inc` (`scripts/sync-local-d1-from-remote.ts`)
- **Submissions & Pending Confirmations**: `npm run submissions:review` (`scripts/review-submissions.ts`), `npm run newsletter:rescue-pending` (`scripts/resend-pending-confirmations.ts`)

## 3. Targeted Verification (< 1s)

```bash
npm run test:unit -- tests/sync-health.test.ts tests/ops-check.test.ts tests/deploy-web-and-post-publish.test.ts tests/arch-golden-rules.test.ts
```
