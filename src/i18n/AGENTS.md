# Scoped Rules — `src/i18n/`

- **Symmetric 4-Locale Domains**: Edit only the relevant slice in `domains/*.ts` or `docs/*.ts` (or `island-copy.ts` / `signal-detail-copy.ts` / `weekly-report-copy.ts`), updating `en`, `zh`, `zh-TW`, `ja` side-by-side in one edit.
- **Zero CJK in `en`**: Never place Han, Hiragana, or Katakana characters in `en` values. Use natural Taiwan Mandarin (`zh-TW`) phrasing.
- **Client Bundle Isolation**: Never import `dictionaries.ts` into client-hydrated `src/components/islands/**`; project single-locale props on the server via `island-copy.ts`.
- **Verify**: `npm run test:unit -- tests/card-p0.test.ts tests/arch-golden-rules.test.ts`
