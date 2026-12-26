# Scoped Rules — `src/worker/`

- **10ms CPU / 128 MB Cap**: Zero heavy modules (`opencc-js`, `satori`, `resvg`, `sharp`, `postgres`). Fast-reject scanner paths, invalid locales, empty hubs, and stale `/_astro/*` chunks at `< 0.05ms` in `gateway/fast-reject-and-redirects.ts` & `gateway/locale-route-guards.ts`.
- **Edge Cache (`caches.default`)**: Never use Workers KV. Isolate `Accept: text/markdown` under internal `?__afr_rep=md` with external `Cache-Control: private, no-cache` + `CDN-Cache-Control: no-store` + `Vary: Accept, Accept-Encoding` (`gateway/edge-cache-pipeline.ts` & `gateway/app.ts`). Honor `X-Radar-Degraded: 1` (`private, no-store`, skip cache put).
- **API Sub-Routers (`routes/api/*`)**: Edit the specific domain module (`newsletter.ts`, `newsletter-store.ts`, `newsletter-html.ts`, `feedback.ts`, `submissions.ts`, `signals-and-search.ts`, `ops-and-revalidate.ts`). Always read request bodies via `readBoundedJsonBody`, hash IPs via async Web Crypto `SHA-256`, and preserve exact route order in `routes/api.ts`.
- **Verify**: `npm run test:unit -- tests/seo-and-routing.test.ts tests/worker-prod-hardening.test.ts tests/arch-golden-rules.test.ts`
