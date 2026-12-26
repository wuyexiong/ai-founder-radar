---
name: radar-i18n-and-islands
description: >-
  4-locale (`en`, `zh`, `zh-TW`, `ja`) domain dictionary layout (`src/i18n/**`)
  and Preact `client:idle` Islands (`src/components/islands/**`) architecture.
  Use whenever modifying UI copy, adding localized fields, or editing Preact
  islands and Astro components.
---

# 4-Locale i18n & Preact Islands Guide (`src/i18n/` & `src/components/islands/`)

## 1. Exact Copy File Map (Edit Only the Relevant Domain Slice)

- **Main UI Dictionary Domains** (`src/i18n/domains/` -> assembled in `src/i18n/dictionaries.ts`):
  - `types.ts`: `Dictionary`, `CardLensLabels`, domain slice types
  - `nav-and-layout.ts`: `meta`, `header`, `footer`, `notFound`, `errorPage`
  - `board-and-filters.ts`: `overview`, `tabs`, `filters`, `savedToolbar`
  - `card-and-lenses.ts`: `card`, `signalDetail`, `getCardLensLabels` (4 categories x 4 locales)
  - `sidebar-and-newsletter.ts`: `sidebar`, recommended tools, newsletter states
  - `modals-and-share.ts`: `xShare`, `feedback`
  - `hubs-and-archives.ts`: `hub`
- **Static & Feature-Scoped Copy**:
  - `src/i18n/docs/about.ts`, `privacy.ts`, `submit.ts` (re-exported via `src/i18n/static-docs.ts`)
  - `src/i18n/island-copy.ts`: Single-locale trimmed prop builders (`CardIslandCopy`, `HeaderIslandCopy`, `BoardIslandCopy`, `NewsletterIslandCopy`)
  - `src/i18n/signal-detail-copy.ts`: Standalone Signal Detail V2 & ROI Calculator copy (`getSignalDetailV2Copy`)
  - `src/i18n/weekly-report-copy.ts`: Weekly Verified Revenue Report & Leaderboard copy (`getWeeklyReportCopy`)
  - `src/lib/seo-taxonomy/`: `topic-copy.ts` (`TOPIC_SLUGS`), `topic-definitions.ts`, `sources.ts` (`SOURCE_PLATFORMS`), `matchers-and-helpers.ts`
  - `src/lib/x-share/`: `types-and-weighting.ts`, `extractors-and-context.ts`, `post-templates.ts`, `copy-builders.ts`

## 2. Exact Preact Islands Map (`src/components/islands/`)

- **Homepage / Archive / Hub Board**:
  - `BoardFilterIsland.tsx` + `board/`:
    - `board/types.ts`: Filter & count types
    - `board/filter-counts.ts`: Pure filtering, sorting, search matching & count derivation
    - `board/use-board-data.ts`: Saved snapshots, deferred `/[locale]/home-signals.json` fetch, `/api/signals/search` FTS5 hook
    - `board/use-board-view-sync.ts`: URL/sessionStorage filter & scroll restoration
    - `board/BoardControlsToolbar.tsx`, `BoardPlatformBar.tsx`, `SavedVaultToolbar.tsx`, `BoardSignalStream.tsx`
- **Cards, Modals & Detail**:
  - `SignalCard.tsx`, `SignalCardIcons.tsx`, `HeaderControls.tsx`, `NewsletterCard.tsx`
  - `SignalDetailActions.tsx`, `SignalDecisionTools.tsx`, `WeeklyRevenueTableIsland.tsx`, `SubmitProductForm.tsx`, `TurnstileField.tsx`
  - `LazyXShareModal.tsx` -> `XShareModal.tsx`; `LazyFeedbackModal.tsx` -> `FeedbackModal.tsx`

## 3. Non-Negotiable UI & i18n Guardrails

1. **Symmetric 4-Locale + Zero CJK in `en`**: Every new key MUST populate `en`, `zh`, `zh-TW`, `ja` side-by-side (`Record<Locale, ...>`). Never leak Han/Hiragana/Katakana characters into `en`. Use `zh-TW` Taiwan terminology (e.g. 軟體/伺服器/專案/變現).
2. **Trimmed Single-Locale Island Props**: Never import `dictionaries.ts` or `seo-taxonomy.ts` inside client-bundled Island code (`src/components/islands/**` or `saved-portability.ts`). Resolve single-locale copy on the server via `island-copy.ts` and pass trimmed props + explicit `turnstileSiteKey`.
3. **Preact SSR Icon & Lazy Modal Hygiene**:
   - Pass `class="..."` (NEVER `className="..."`) to all `lucide-preact` icons so SSR attributes render properly.
   - Keep `import.meta.env.SSR` guards in `LazyFeedbackModal.tsx` and `LazyXShareModal.tsx` so modal chunks never bloat `dist/server/`.
   - Never add automatic link prefetching on `<a>` links.

## 4. Targeted Verification (< 1s)

```bash
npm run test:unit -- tests/card-p0.test.ts tests/radar-view-state.test.ts tests/arch-golden-rules.test.ts
```
