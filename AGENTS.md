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

1. **Never Mass-Invalidate Archival Signal Detail Pages**
   - `src/app/api/revalidate/route.ts` MUST NEVER call `revalidatePath("/[locale]/signal/[id]", "page")`.
   - When `dateKey` is provided by `radar:sync`, revalidate only targeted `dateKey` / `previousDateKey` archive paths (`collectRevalidatePaths`) — do not mass-invalidate all historical `/[locale]/daily/[date]` pages.
   - Keep `export const revalidate = 2592000` (30 days) on `src/app/(localized)/[locale]/signal/[id]/page.tsx` and `src/app/md/[...slug]/route.ts`.

2. **Never Leak Shared `unstable_cache` Tags or Short TTLs onto Signal Detail Routes**
   - In Next.js App Router, calling `unstable_cache(..., { revalidate, tags: ["signals-corpus"] })` inside a Server Component attaches `"signals-corpus"` to that page's `x-next-cache-tags` and can downgrade its ISR revalidate window.
   - `getSignalDetailPayload` (and `warmRadarCorpusOnStartup`) in `src/lib/signals-repo.ts` MUST keep `{ skipPersistentCache: true }` (in-process memory cache + in-flight deduplication only, zero `unstable_cache` calls).
   - After build changes to signal routes, verify `.next/server/app/*/signal/*.meta` contains **zero** `signals-corpus` entries.

3. **Always Set `prefetch={false}` on High-Fanout `<Link>` Lists, Tables & Directories**
   - Next.js `<Link>` prefetches RSC payloads automatically on viewport intersection, triggering massive runtime ISR writes for unbuilt routes even when visitors never click.
   - Every `<Link>` rendered inside list cards (`SignalCard`), benchmark tables (`HubBenchmarkTable`), leaderboards, language switchers, or hub directories pointing to `/[locale]/signal/[id]`, `/[locale]/topic/[tag]`, `/[locale]/source/[platform]`, or `/[locale]/daily/[date]` MUST explicitly include `prefetch={false}`.

4. **Control Data Cache Frequency, Closed-Enum `dynamicParams`, & Payload Size**
   - Keep `CORPUS_CACHE_REVALIDATE_SECONDS >= 43200` (12h+) in `src/lib/signals-repo.ts`, and keep Hub/Feed/LLMs route `revalidate >= 43200` (`topic/[tag]`, `source/[platform]`, `feed.xml`, `llms*.txt`). Freshness on publish is driven by on-demand `revalidateTag("signals-corpus")` + `collectRevalidatePaths` in `radar:sync`, not short polling intervals or read-only `watchdog` checks.
   - Closed-enum routes (`[locale]/layout.tsx`, `topic/[tag]/page.tsx`, `source/[platform]/page.tsx`) MUST keep `export const dynamicParams = false` so unknown scanner paths return static 404s at the CDN edge with zero Serverless CPU / ISR cost.
   - Trim props passed across Server-to-Client (`"use client"`) boundaries: every extra 8 KB serialized into HTML + RSC Flight payload costs additional ISR Write units per page.
