# Tests Domain Routing Index (`tests/`)

> **Low-Context Testing Rule**: Never run the full 36-file suite repeatedly during iterative edits. Run **only** the 1–2 domain test files mapped below + `npm run check:arch` (`< 1s`, `< 20` lines of output). Run full `TMPDIR=/tmp npm test` once at final verification.

```bash
# Run a single domain test + fast architecture guardrails (< 1s):
npm run test:unit -- tests/<domain>.test.ts tests/arch-golden-rules.test.ts
```

## 1. Feature Domain → Exact Test File Map

| Feature / Module Modified | Primary Test File(s) to Run |
| :--- | :--- |
| **Global $0 Architecture, 4-Locale EN Purity, Bundle & Modularity Budgets** | `tests/arch-golden-rules.test.ts` |
| **Data Collectors (HN, PH, GitHub, Reddit, IH, TrustMRR, Acquire, Jina)** | `tests/collectors.test.ts` |
| **Data Collectors (App Store Indie Dark-Horse, Microns.io, Skool MRR)** | `tests/wave6-sprint3-collectors.test.ts` |
| **URL Canonicalization, Cross-Source Merge & 30d Growth Milestones** | `tests/url-canonical-and-milestones.test.ts` |
| **AI Distiller (Gemini / OpenAI-compatible, Retry, Prompt Guard, Strict Revenue)** | `tests/ai-distiller.test.ts`, `tests/card-p1-p2.test.ts` |
| **D1 Signals Repo (`signals-repo/*`), 4-in-1 / 5-in-1 Batch, Covering Indexes** | `tests/cloudflare-migration.test.ts`, `tests/worker-prod-hardening.test.ts` |
| **Signal Card UI, Lens Labels, Subtitles, Lifecycle Age & Outbound Links** | `tests/card-p0.test.ts`, `tests/card-p1-p2.test.ts` |
| **Board Filter Island, Scroll/URL State, Deferred `home-signals.json`** | `tests/radar-view-state.test.ts`, `tests/web-analytics-env.test.ts` |
| **FTS5 Search (`/api/search`), CJK Bigrams, Domain Search, Saved Vault** | `tests/wave-b-search-og-saved.test.ts`, `tests/wave6-sprint2-loop.test.ts` |
| **Signal Detail Page (`/[locale]/signal/[id]`), Dossier, 4-Vitals, Calculator** | `tests/signal-detail-dossier.test.ts`, `tests/seo-geo-dossier-upgrade.test.ts` |
| **Weekly Verified Revenue Reports (`/[locale]/reports/weekly-revenue*`)** | `tests/weekly-revenue-report.test.ts` |
| **Newsletter Subscribe / Confirm / Unsubscribe & Resend Daily Digest** | `tests/newsletter.test.ts`, `tests/wave6-sprint2-loop.test.ts` |
| **User Feedback Modal & `/api/feedback` Rate Limits** | `tests/feedback.test.ts` |
| **Founder Product Submissions (`/[locale]/submit`, `/api/submissions`, Review CLI)** | `tests/product-submissions.test.ts`, `tests/wave6-sprint2-loop.test.ts` |
| **X Share Studio (`x-share.ts`, `x-card-canvas.ts`, `XShareModal.tsx`)** | `tests/x-share.test.ts` |
| **Hono Worker Gateway, Fast-Reject, 308 Redirects, Edge Cache & Security Headers** | `tests/seo-and-routing.test.ts`, `tests/worker-prod-hardening.test.ts` |
| **SEO Metadata, JSON-LD, Sitemaps, `robots.txt`, `llms*.txt`, `.md` Twins, RSS** | `tests/seo-and-routing.test.ts`, `tests/seo-geo-step1-step2.test.ts`, `tests/wave-a-growth.test.ts` |
| **Web Analytics (Cloudflare Beacon, PostHog/GA/Clarity Defer) & Privacy Copy** | `tests/web-analytics-env.test.ts`, `tests/wave6-seo-geo-analytics.test.ts` |
| **Offline Sync (`sync-radar.ts`), Watchdog Health, Snapshots & Post-Deploy Publish** | `tests/sync-health.test.ts`, `tests/deploy-web-and-post-publish.test.ts`, `tests/sync-time-display.test.ts` |
| **Local Dev Stability & Remote-to-Local D1 Sync (`sync-local-d1-from-remote.ts`)** | `tests/local-dev-sync-and-stability.test.ts` |
| **Production Ops Health Check CLI (`scripts/ops-check.ts`)** | `tests/ops-check.test.ts` |

## 2. Historical `wave*` & Audit Test Reference (Only Run When Touching Listed Invariants)

- `tests/wave1.test.ts`: Sublabel localization, stream interleaving, deterministic clock, `HeaderControls` SSR archive popover (`hidden` class), SSRF IP checks, `BackToTopButton.astro`.
- `tests/wave1-golden-rules.test.ts`: Island prop payload trimming, `clsx`-only `cn()`, lazy modal loading (`LazyFeedbackModal` / `LazyXShareModal`), `llms.txt` footer link.
- `tests/wave2-golden-rules.test.ts`: Staticized sitemaps/`llms.txt`/RSS headers, D1 composite indexes, atomic newsletter subscribe batch, FTS5 tokenizer tuning.
- `tests/wave3-golden-rules.test.ts`: Shared SVG sprite icons, bounded header archive dates, 0-extra-RTT `peerAvgScore`, dynamic `local-fallback-dataset` lazy import, `lucide-preact` `class=` SSR check.
- `tests/wave4-golden-rules.test.ts`: `X-Radar-Degraded` cache anti-poisoning, FTS5 `CROSS JOIN` ordering, streaming body cap (`readBoundedJsonBody`), idempotency & post-deploy `/en/daily/:date` probe.
- `tests/wave5-growth-roi.test.ts`: Header navigation, weekly cadence copy, SEO indexability score pruning (`>= 7.0`), badge exchange `/badges/*`, CJK search tokenization.
- `tests/code-review-remediations.test.ts`: Cross-cutting security/edge regressions (Turnstile hostnames, cron pipeline ordering, `_headers` integrity).
