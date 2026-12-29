import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, it } from "node:test";

import { getCardLensLabels, getDictionary } from "@/i18n/dictionaries";
import {
  buildBoardIslandCopy,
  buildCardIslandCopy,
  buildDetailActionsIslandCopy,
  buildFeedbackIslandCopy,
  buildHeaderIslandCopy,
  buildNewsletterIslandCopy,
  buildXShareIslandCopy,
} from "@/i18n/island-copy";
import { getSignalDetailV2Copy } from "@/i18n/signal-detail-copy";
import {
  getAboutDocCopy,
  getPrivacyDocCopy,
  getSubmitDocCopy,
} from "@/i18n/static-docs";
import { getWeeklyReportCopy } from "@/i18n/weekly-report-copy";
import { SOURCE_DEFINITIONS, TOPIC_DEFINITIONS } from "@/lib/seo-taxonomy";
import type { SignalCategory } from "@/types/signal";

const ROOT = process.cwd();
const CJK_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

function walkFiles(
  dir: string,
  predicate: (relPath: string) => boolean
): string[] {
  if (!existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    const rel = relative(ROOT, full).replaceAll("\\", "/");
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, predicate));
    } else if (predicate(rel)) {
      results.push(full);
    }
  }
  return results;
}

function collectStrings(value: unknown, pathPrefix = "$"): Array<{ path: string; text: string }> {
  if (typeof value === "string") {
    return [{ path: pathPrefix, text: value }];
  }
  if (typeof value === "function") {
    try {
      const sample = (value as (...args: unknown[]) => unknown)("2026-W48", 12, "2026-11-30");
      if (typeof sample === "string") {
        return [{ path: `${pathPrefix}()`, text: sample }];
      }
    } catch {
      return [];
    }
    return [];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item, idx) => collectStrings(item, `${pathPrefix}[${idx}]`));
  }
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([k, v]) =>
      collectStrings(v, `${pathPrefix}.${k}`)
    );
  }
  return [];
}

describe("Unified Architecture, $0 Golden Rules & Anti-Bloat Modularity Gate", () => {
  it("1. Golden Rule #1: blocks forbidden heavy modules from Web/Worker runtime and package.json", () => {
    const pkgRaw = readFileSync(resolve(ROOT, "package.json"), "utf8");
    for (const bannedPkg of [
      '"postgres"',
      '"drizzle-orm"',
      '"satori"',
      '"@resvg/resvg-js"',
      '"resvg"',
      '"sharp"',
      '"vinext"',
      '"tailwind-merge"',
    ]) {
      assert.equal(
        pkgRaw.includes(bannedPkg),
        false,
        `package.json must never include heavy/retired dependency ${bannedPkg}`
      );
    }

    const offlineOnlyPrefixes = [
      "src/lib/zh-convert.ts",
      "src/lib/ai-distiller",
      "src/lib/collectors",
      "src/lib/weekly-report-sync.ts",
      "src/lib/submission-review.ts",
      "src/types/opencc-js.d.ts",
    ];
    const forbiddenImportRe =
      /from\s+["'](?:opencc-js|satori|@resvg\/resvg-js|resvg|sharp|postgres|drizzle-orm|vinext|next\/og|@vercel\/og)["']/;

    const runtimeFiles = walkFiles(resolve(ROOT, "src"), (rel) => {
      if (!/\.(ts|tsx|astro|mjs)$/.test(rel)) return false;
      return !offlineOnlyPrefixes.some((prefix) => rel.startsWith(prefix));
    });

    const violations: string[] = [];
    for (const file of runtimeFiles) {
      const src = readFileSync(file, "utf8");
      if (forbiddenImportRe.test(src)) {
        violations.push(relative(ROOT, file));
      }
    }
    assert.deepEqual(
      violations,
      [],
      "Runtime Web/Worker files must never import heavy offline/image/ORM modules"
    );

    const distServerDir = resolve(ROOT, "dist/server");
    if (existsSync(distServerDir)) {
      const serverBundles = walkFiles(distServerDir, (rel) => /\.(mjs|js)$/.test(rel));
      for (const bundle of serverBundles) {
        const code = readFileSync(bundle, "utf8");
        for (const forbiddenBundleToken of [
          "opencc-js",
          "@vercel/og",
          "drizzle-orm",
        ]) {
          assert.equal(
            code.includes(forbiddenBundleToken),
            false,
            `dist/server bundle ${relative(ROOT, bundle)} leaked ${forbiddenBundleToken}`
          );
        }
      }
    }
  });

  it("2. Golden Rule #2: preserves dual-layer security headers without /* Cache-Control collision and zero KV bindings", () => {
    const headersRaw = readFileSync(resolve(ROOT, "public/_headers"), "utf8");
    const blocks = headersRaw.split(/\n(?=\/)/);
    const globalBlock = blocks.find((b) => b.trimStart().startsWith("/*\n"));
    assert.ok(globalBlock, "public/_headers must define a /* security header block");

    for (const headerName of [
      "Content-Security-Policy:",
      "X-Content-Type-Options:",
      "X-Frame-Options:",
      "Referrer-Policy:",
      "Permissions-Policy:",
      "Strict-Transport-Security:",
    ]) {
      assert.ok(
        globalBlock.includes(headerName),
        `public/_headers /* block missing ${headerName}`
      );
    }
    assert.equal(
      /Cache-Control:/i.test(globalBlock),
      false,
      "public/_headers /* must NEVER set Cache-Control (prevents comma-joined collision with /_astro/* immutable)"
    );

    const wranglerRaw = readFileSync(resolve(ROOT, "wrangler.jsonc"), "utf8");
    assert.equal(wranglerRaw.includes("kv_namespaces"), false);
    assert.equal(wranglerRaw.includes("run_worker_first"), false);
    assert.ok(wranglerRaw.includes('"html_handling": "drop-trailing-slash"'));
    assert.ok(wranglerRaw.includes('"not_found_handling": "none"'));
  });

  it("3. Golden Rule #3: enforces D1 signal_items rowid preservation and O(1) signal_fts rowid sync", () => {
    const sqlConsumers = [
      ...walkFiles(resolve(ROOT, "src"), (r) => /\.(ts|tsx)$/.test(r)),
      ...walkFiles(resolve(ROOT, "scripts"), (r) => /\.ts$/.test(r)),
      ...walkFiles(resolve(ROOT, "migrations"), (r) => /\.sql$/.test(r)),
    ];

    const violations: string[] = [];
    for (const file of sqlConsumers) {
      const content = readFileSync(file, "utf8");
      if (/INSERT\s+OR\s+REPLACE\s+INTO\s+signal_items\b/i.test(content)) {
        violations.push(`${relative(ROOT, file)}: uses INSERT OR REPLACE INTO signal_items`);
      }
      if (/(?:DELETE\s+FROM|UPDATE)\s+signal_fts\s+WHERE\s+signal_id\b/i.test(content)) {
        violations.push(`${relative(ROOT, file)}: scans UNINDEXED signal_fts.signal_id`);
      }
    }
    assert.deepEqual(violations, []);
  });

  it("4. Golden Rule #4 & Preact SSR: enforces lazy fallback isolation, trimmed client bundles, and lucide class= attributes", () => {
    const repoFiles = [
      resolve(ROOT, "src/lib/signals-repo.ts"),
      ...walkFiles(resolve(ROOT, "src/lib/signals-repo"), (r) => /\.ts$/.test(r)),
    ];
    for (const file of repoFiles) {
      const src = readFileSync(file, "utf8");
      assert.equal(
        src.includes("local-signals.json"),
        false,
        `${relative(ROOT, file)} must lazy-load local-fallback-dataset instead of local-signals.json`
      );
    }

    const savedSrc = readFileSync(resolve(ROOT, "src/lib/saved-portability.ts"), "utf8");
    assert.equal(savedSrc.includes("dictionaries"), false);
    assert.equal(savedSrc.includes("seo-taxonomy"), false);

    // Block client-hydrated Preact Islands & view-state helpers from value-importing
    // full 4-locale dictionaries, server copy builders, zh-tw-light, or full taxonomy/repo barrels.
    const clientBundleGuardFiles = [
      resolve(ROOT, "src/lib/radar-view-state.ts"),
      ...walkFiles(resolve(ROOT, "src/components/islands"), (r) => /\.(ts|tsx)$/.test(r)),
    ];
    const forbiddenClientValueImportRe =
      /^\s*import\s+(?!type\b)[\w*$,{}\s]+?\bfrom\s+["']@\/(?:i18n\/(?:dictionaries|island-copy)|lib\/(?:zh-tw-light|seo-taxonomy|revenue-report|signals-repo))["']/m;
    const clientLeakViolations: string[] = [];
    for (const file of clientBundleGuardFiles) {
      const src = readFileSync(file, "utf8");
      if (forbiddenClientValueImportRe.test(src)) {
        clientLeakViolations.push(relative(ROOT, file));
      }
    }
    assert.deepEqual(
      clientLeakViolations,
      [],
      "Client Islands must use import type or zero-dep leaf helpers instead of pulling 4-locale dictionaries/barrels into browser JS"
    );

    for (const lazyRel of [
      "src/components/islands/LazyFeedbackModal.tsx",
      "src/components/islands/LazyXShareModal.tsx",
    ]) {
      const src = readFileSync(resolve(ROOT, lazyRel), "utf8");
      assert.ok(
        src.includes("import.meta.env.SSR"),
        `${lazyRel} must guard dynamic modal import with import.meta.env.SSR`
      );
    }

    const uiFiles = walkFiles(resolve(ROOT, "src"), (r) => /\.(tsx|jsx|astro)$/.test(r));
    const lucideImports: string[] = [];
    for (const file of uiFiles) {
      const src = readFileSync(file, "utf8");
      if (/from\s+["']lucide-preact["']/.test(src)) {
        lucideImports.push(relative(ROOT, file));
      }
    }
    assert.deepEqual(
      lucideImports,
      [],
      "UI components must use zero-JS SVG sprite icons (CardIcon / UiIcon) instead of lucide-preact"
    );

    const distAstroDir = resolve(ROOT, "dist/client/_astro");
    if (existsSync(distAstroDir)) {
      const clientChunks = readdirSync(distAstroDir).filter((f) => f.endsWith(".js"));
      for (const chunk of clientChunks) {
        assert.equal(
          /^(?:dictionaries|createLucideIcon)\./i.test(chunk),
          false,
          `dist/client/_astro/${chunk} must not leak 4-locale dictionaries or lucide-preact runtime into client JS`
        );
      }
    }
  });

  it("5. 4-Locale Symmetry: guarantees zero CJK leaks across all English (en) dictionaries, islands, docs, and SEO taxonomies", () => {
    const enDict = getDictionary("en");
    const categories: SignalCategory[] = [
      "launch",
      "revenue",
      "pain_point",
      "ai_trend",
    ];
    const enPayloads: Array<[string, unknown]> = [
      ["dictionary.en", enDict],
      ...categories.map((cat): [string, unknown] => [
        `cardLens.en.${cat}`,
        getCardLensLabels(enDict.card, cat),
      ]),
      ["aboutDoc.en", getAboutDocCopy("en")],
      ["privacyDoc.en", getPrivacyDocCopy("en")],
      ["submitDoc.en", getSubmitDocCopy("en")],
      ["cardIsland.en", buildCardIslandCopy("en")],
      ["headerIsland.en", buildHeaderIslandCopy("en")],
      ["newsletterIsland.en", buildNewsletterIslandCopy("en")],
      ["feedbackIsland.en", buildFeedbackIslandCopy("en")],
      ["xShareIsland.en", buildXShareIslandCopy("en")],
      ["boardIsland.en", buildBoardIslandCopy("en")],
      ["detailActionsIsland.en", buildDetailActionsIslandCopy("en")],
      ["signalDetailV2.en", getSignalDetailV2Copy("en")],
      ["weeklyReport.en", getWeeklyReportCopy("en")],
      [
        "topicTaxonomy.en",
        Object.fromEntries(
          Object.entries(TOPIC_DEFINITIONS).map(([k, v]) => [k, v.copy.en])
        ),
      ],
      [
        "sourceTaxonomy.en",
        Object.fromEntries(
          Object.entries(SOURCE_DEFINITIONS).map(([k, v]) => [k, v.copy.en])
        ),
      ],
    ];

    const leaks: string[] = [];
    for (const [scope, payload] of enPayloads) {
      for (const { path, text } of collectStrings(payload, scope)) {
        if (CJK_RE.test(text)) {
          leaks.push(`${path} => "${text}"`);
        }
      }
    }
    assert.deepEqual(leaks, [], "English (en) copy must contain zero CJK characters");
  });

  it("6. Anti-God-File Modularity & Barrel Hygiene: keeps modules within single-read-window budgets and free of index.ts collisions", () => {
    const modularDirs: Array<{ dir: string; facade?: string; maxLines: number }> = [
      { dir: "src/lib/signals-repo", facade: "src/lib/signals-repo.ts", maxLines: 600 },
      { dir: "src/lib/collectors/shared", maxLines: 600 },
      { dir: "src/lib/collectors/providers", maxLines: 600 },
      { dir: "src/lib/collectors/url", facade: "src/lib/collectors/url-canonical.ts", maxLines: 600 },
      { dir: "src/worker/gateway", facade: "src/worker/gateway.ts", maxLines: 550 },
      { dir: "src/worker/routes/api", facade: "src/worker/routes/api.ts", maxLines: 550 },
      { dir: "src/lib/seo", facade: "src/lib/seo.ts", maxLines: 550 },
      { dir: "src/lib/seo-taxonomy", facade: "src/lib/seo-taxonomy.ts", maxLines: 550 },
      { dir: "src/lib/feeds", facade: "src/lib/feeds.ts", maxLines: 550 },
      { dir: "src/lib/signal-dossier", facade: "src/lib/signal-dossier.ts", maxLines: 550 },
      { dir: "src/lib/ai-distiller", facade: "src/lib/ai-distiller.ts", maxLines: 550 },
      { dir: "src/lib/revenue-report", facade: "src/lib/revenue-report.ts", maxLines: 550 },
      { dir: "src/lib/newsletter", facade: "src/lib/newsletter.ts", maxLines: 550 },
      { dir: "src/lib/x-share", facade: "src/lib/x-share.ts", maxLines: 550 },
      { dir: "src/i18n/domains", facade: "src/i18n/dictionaries.ts", maxLines: 550 },
      { dir: "src/i18n/docs", facade: "src/i18n/static-docs.ts", maxLines: 550 },
      { dir: "src/components/islands/board", facade: "src/components/islands/BoardFilterIsland.tsx", maxLines: 550 },
      { dir: "scripts/sync", facade: "scripts/sync-radar.ts", maxLines: 550 },
      { dir: "scripts/ops", facade: "scripts/ops-check.ts", maxLines: 550 },
    ];

    const budgetViolations: string[] = [];
    for (const { dir, facade, maxLines } of modularDirs) {
      const indexTs = resolve(ROOT, dir, "index.ts");
      const indexTsx = resolve(ROOT, dir, "index.tsx");
      if (existsSync(indexTs) || existsSync(indexTsx)) {
        budgetViolations.push(`${dir}/index.ts(x) is forbidden alongside sibling facade`);
      }

      if (facade) {
        const facadeLines = readFileSync(resolve(ROOT, facade), "utf8").split("\n").length;
        if (facadeLines > 460) {
          budgetViolations.push(`Facade ${facade} grew to ${facadeLines} lines (max 460)`);
        }
      }

      const files = walkFiles(resolve(ROOT, dir), (r) => /\.(ts|tsx)$/.test(r));
      for (const file of files) {
        const lineCount = readFileSync(file, "utf8").split("\n").length;
        if (lineCount > maxLines) {
          budgetViolations.push(
            `${relative(ROOT, file)} has ${lineCount} lines (exceeds ${maxLines}-line single-read budget)`
          );
        }
      }
    }

    // Repository-wide TypeScript ceiling: prevent any new 1,000+ line TS monolith
    const repoTsFiles = [
      ...walkFiles(resolve(ROOT, "src"), (r) => /\.(ts|tsx)$/.test(r)),
      ...walkFiles(resolve(ROOT, "scripts"), (r) => /\.ts$/.test(r)),
    ];
    const staticDataWhitelist = new Set(["src/lib/zh-tw-light.ts"]);
    for (const file of repoTsFiles) {
      const rel = relative(ROOT, file).replaceAll("\\", "/");
      if (staticDataWhitelist.has(rel)) continue;
      const lineCount = readFileSync(file, "utf8").split("\n").length;
      if (lineCount > 1000) {
        budgetViolations.push(
          `${rel} has ${lineCount} lines (exceeds 1,000-line repository TS ceiling; split by domain)`
        );
      }
    }

    assert.deepEqual(budgetViolations, []);
  });
});
