# AI Founder Radar — Agent Engineering Guidelines

## Project Overview & Stack
- **Stack**: Next.js 15 App Router, React 19, TypeScript, Tailwind CSS v4, Drizzle ORM + Supabase PostgreSQL (`local-signals.json` offline fallback).
- **Locales**: Symmetric 4-locale architecture (`en`, `zh`, `zh-TW`, `ja`). Never leak CJK characters into `en` copy, metadata, JSON-LD, or shared route skeletons.
- **Deployment Tier**: Hosted on **Vercel Hobby** — strictly respect Hobby plan limits (rolling 30-day **200K ISR Writes** hard cap; max **1 daily Vercel Cron** in `vercel.json`).

## Verification Commands
- Typecheck: `./node_modules/.bin/tsc --noEmit` (or `npm run typecheck`)
- Full Unit Tests: `node --import tsx --test tests/*.test.ts` (or `npm test`)
- Production Build: `./node_modules/.bin/next build` (or `npm run build`)

## Hard Guardrails: Vercel ISR Writes & Caching (CRITICAL)

Vercel meters ISR and Data Cache writes in **8 KB write units** (rolling 30-day 200K cap on Hobby; exceeding pauses production). Follow all 4 rules strictly whenever touching routes, caching, revalidation, or navigation links:

1. **Never Mass-Invalidate Archival Signal Detail, Daily Archive, or Untouched Hub Pages**
   - `src/app/api/revalidate/route.ts` MUST NEVER call `revalidatePath("/[locale]/signal/[id]", "page")`.
   - When `dateKey` / `topics` / `sources` are provided by `radar:sync`, revalidate only targeted `dateKey` / `previousDateKey` archive paths and touched `topic`/`source` hub paths (`collectRevalidatePaths`) — do not mass-invalidate all historical `/[locale]/daily/[date]` or all 80 hub pages.
   - Keep `export const revalidate = 2592000` (30 days) on `src/app/(localized)/[locale]/signal/[id]/page.tsx`, `src/app/(localized)/[locale]/daily/[date]/page.tsx`, and `src/app/md/[...slug]/route.ts`.

2. **Never Leak Shared `unstable_cache` Tags or Short TTLs onto Archival or Hub Routes**
   - In Next.js App Router, calling `unstable_cache(..., { revalidate, tags: ["signals-corpus"] })` inside a Server Component attaches `"signals-corpus"` to that page's `x-next-cache-tags` and causes `revalidateTag("signals-corpus")` to mass-wipe Full Route Cache entries.
   - `getSignalDetailPayload`, `getRadarPayload(..., isArchiveRoute = true)`, `getTopicHubPayload`, `getSourceHubPayload`, and `warmRadarCorpusOnStartup` in `src/lib/signals-repo.ts` MUST keep `{ skipPersistentCache: true }` (in-process memory cache + in-flight deduplication only, zero `unstable_cache` calls).
   - After build changes, verify `.next/server/app/*/signal/*.meta`, `.next/server/app/*/daily/*.meta`, `.next/server/app/*/topic/*.meta`, and `.next/server/app/*/source/*.meta` contain **zero** `signals-corpus` entries.

3. **Always Set `prefetch={false}` on `<Link>` Components**
   - Next.js `<Link>` prefetches RSC payloads automatically on viewport intersection, triggering massive runtime ISR writes for unbuilt routes even when visitors never click.
   - Every `<Link>` rendered across cards, tables, leaderboards, date pickers, language switchers, breadcrumbs, or hub directories MUST explicitly include `prefetch={false}`.

4. **Control Data Cache Frequency, Closed-Enum `dynamicParams`, Supabase Egress & Payload Size**
   - Keep `CORPUS_CACHE_REVALIDATE_SECONDS >= 43200` (12h+) in `src/lib/signals-repo.ts`, and keep Home/Hub/Feed/LLMs/Sitemap route `revalidate >= 43200` (`[locale]/page.tsx`, `topic/[tag]`, `source/[platform]`, `feed.xml`, `llms*.txt`, `sitemap*.xml`). Freshness on publish is driven by on-demand `revalidateTag("signals-corpus")` + `collectRevalidatePaths` in `radar:sync`, not short polling intervals or read-only `watchdog` checks.
   - Closed-enum routes (`[locale]/layout.tsx`, `topic/[tag]/page.tsx`, `source/[platform]/page.tsx`) MUST keep `export const dynamicParams = false` (and `/og/[...slug]` must return fast 404s on invalid slugs) so unknown scanner paths cost zero Serverless CPU / ISR writes.
   - Trim props passed across Server-to-Client (`"use client"`) boundaries (`trimRadarPayloadForClient` / `trimSignalDetailPayloadForClient`) and project lightweight columns instead of full `translations` JSONB on wide Supabase scans.

## Zero-Cost Indie Architecture Principles (Always Active)

Operate under a strict **$0 Free-Tier FinOps** mindset across every code, route, database, and cron change:

1. **Static & Edge-Cache First**: Any page or response identical across visitors MUST use build-time SSG or long-lived CDN/ISR caching. Drive updates via targeted event/webhook invalidation — never short polling TTLs or full-site cache wipes.
2. **Zero Implicit Request/Payload Amplification**: Disable automatic viewport prefetching on dense links; forbid unthrottled client `useEffect` fetch/retry loops; strip unused fields before crossing Server-to-Client or cache boundaries.
3. **Indexed & Narrow-Column DB Queries**: Every `WHERE` / `ORDER BY` path MUST hit an index (zero full-table scans). Project only required columns on list/index queries to protect database egress quotas.
4. **Edge Reject & Abuse Protection**: Reject unknown enum routes and malformed slugs/params with fast 404s before touching DB or heavy CPU (e.g., image rendering). Enforce rate limits, timeouts, and idempotency guards on all public write, email, and LLM endpoints.
5. **Proactive Quota Impact Disclosure**: Whenever introducing a new route, cron job, scraper, or compute-heavy handler, explicitly state which free-tier meter it consumes (ISR Writes, CPU ms, DB Rows/Egress, Bandwidth, API calls) and its estimated daily volume.

