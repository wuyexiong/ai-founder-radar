---
name: radar-collectors
description: >-
  Architecture, SSRF safety, strict revenue classification, and provider map for
  AI Founder Radar's 14 data source collectors (`src/lib/collectors/**`). Use
  whenever adding, debugging, or modifying any scraper, parser, Jina reader, or
  URL canonicalization / cross-source milestone rule.
---

# Radar Data Collectors Guide (`src/lib/collectors/`)

All collectors run **strictly offline** in GitHub Actions (`scripts/sync-radar.ts` -> `scripts/sync/daily-collect.ts`), NEVER inside `workerd` HTTP handlers.

## 1. Exact File Map (Read Only the Target Provider)

- **Shared Infrastructure** (`src/lib/collectors/shared/`):
  - `types.ts`: `RawFetchedItem`, `GitHubStats`
  - `scan-counter.ts`: Singleton `scannedRawCandidates` state (`resetScannedCandidatesCount`, `getScannedCandidatesCount`, `addScannedCountFromExternal`, `addScannedCount`)
  - `http-ssrf.ts`: `isSafePublicHttpUrl`, `isSafeHttpsUrl`, `fetchWithTimeout`, `readHtmlSnippetLimited`, `fetchHtmlBounded`, `mapWithConcurrency`
  - `html-text.ts`: XML/HTML entity decoders, `stripHtmlAndDecode`, `fetchPageMetaSnippet`, `formatCompactUsd`, `parseDollarValue`
- **Providers** (`src/lib/collectors/providers/` — 1 platform per file):
  - `hackernews.ts`: Show HN & Ask HN Algolia collectors
  - `producthunt.ts` & `producthunt-parser.ts`: Product Hunt RSS/HTML feed & card parsing
  - `github.ts`: GitHub Trending & Breakout repositories + dual star badges
  - `reddit.ts`: Reddit pain-point / SaaS launch threads (Arctic Shift / JSON)
  - `indiehackers.ts`: Indie Hackers home & products feed
  - `trustmrr.ts` & `trustmrr-parser.ts`: Stripe-verified TrustMRR startups & JSON-LD / detail HTML parser
  - `appstore.ts` & `appstore-parser.ts`: iTunes RSS/Lookup + US/JP IAP HTML tier parser + `<18mo` solo indie dark-horse detector
  - `acquire.ts`: Acquire.com verified SaaS M&A listings
  - `empireflippers.ts`: Empire Flippers audited monthly net profit & GA traffic channel M&A listings
  - `microns.ts`: Microns.io verified micro-SaaS listings
  - `skool.ts`: Skool Discovery `__NEXT_DATA__` paid communities (`members * monthlyPrice` MRR)
  - `shopifyapps.ts`: Shopify App Store indie paid merchant plugins (JSON-LD ratings + monthly tiers + launch age)
  - `apify.ts`: Apify Store third-party paid scrapers & automation actors (`FLAT_PRICE_PER_MONTH` / `PAY_PER_EVENT` / `PRICE_PER_DATASET_ITEM`)
- **URL Identity & Cross-Source Merge** (`src/lib/collectors/url/`):
  - `product-identity.ts`: `canonicalizeUrl`, `extractCanonicalProductKey`, App Store track IDs
  - `cross-source-merge.ts`: `mergeCrossSourceBatchCandidates`, commercial priority, `#cross-verified-*` sublabels
  - `milestone-history.ts`: 30-day dedup & `#milestone-*` growth re-entry (`evaluateGrowthMilestoneReentry`, `resolveCandidatesWithHistory`)
- **Jina & Dossier Enrichment**: `jina.ts`, `dossier-context.ts`
- **Public Facades**: `sources.ts`, `extra-sources.ts`, `url-canonical.ts` (re-export barrels; do not create `index.ts` in subfolders).

## 2. Non-Negotiable Collector Rules

1. **SSRF & Bounded I/O**: Validate all outbound URLs with `isSafePublicHttpUrl` / `isSafeHttpsUrl` before fetching; always use `fetchWithTimeout` and `readHtmlSnippetLimited` / `fetchHtmlBounded`.
2. **Scan Counter Accounting**: Call `addScannedCount(n)` from `../shared/scan-counter` for raw items inspected so `sync_runs` health telemetry stays accurate.
3. **Strict Revenue vs. Unit Price**: Never label unit pricing (`$9/mo`, `$79 LTD`), valuation/asking price, upvote counts, or freemium tiers as verified MRR/revenue.
4. **No Circular Barrel Imports**: Inside `providers/*`, `shared/*`, and `url/*`, import sibling modules directly (`../shared/http-ssrf`, `../url/product-identity`), never `../sources` or `../extra-sources`.

## 3. Targeted Verification (< 1s)

```bash
npm run test:unit -- tests/collectors.test.ts tests/wave6-sprint3-collectors.test.ts tests/url-canonical-and-milestones.test.ts tests/arch-golden-rules.test.ts
```
