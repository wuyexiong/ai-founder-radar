# Scoped Rules — `src/lib/collectors/`

- **Offline Only**: Collectors run strictly in Node.js CLI (`scripts/sync/*`), never in `src/worker/**`.
- **1 Provider = 1 File**: Edit only the target platform under `providers/<platform>.ts` (or `url/*.ts` for canonicalization/milestones). Do not create `index.ts` files or import back from `../sources` / `../extra-sources`.
- **Safety & Telemetry**: Validate URLs with `isSafePublicHttpUrl` / `isSafeHttpsUrl` (`shared/http-ssrf.ts`), bound HTML reads via `readHtmlSnippetLimited` / `fetchHtmlBounded`, and report raw inspected counts via `addScannedCount` (`shared/scan-counter.ts`).
- **Verify**: `npm run test:unit -- tests/collectors.test.ts tests/wave6-sprint3-collectors.test.ts tests/url-canonical-and-milestones.test.ts`
