import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { SignalDecisionTools } from "../src/components/islands/SignalDecisionTools";
import { createSqliteD1Executor } from "../src/db/d1-cli";
import { LOCALES } from "../src/i18n/config";
import { getSignalDetailV2Copy } from "../src/i18n/signal-detail-copy";
import {
  distillSignalDossier,
  setDistillerTimingScaleForTests,
} from "../src/lib/ai-distiller";
import { fetchOfflineDossierEvidence } from "../src/lib/collectors/dossier-context";
import {
  buildSignalDossierUpsertStatement,
  buildSignalUpsertStatements,
  executeGroupedStatementsInBatches,
  upsertSignalDossiersInBatches,
} from "../src/lib/d1-write-helpers";
import { buildSignalMarkdownTwin } from "../src/lib/feeds";
import {
  formatSavedSignalsMarkdown,
  parseAndMergeSavedSignalsBackup,
  sanitizeSavedSignalItem,
  serializeSavedSignalsBackup,
} from "../src/lib/saved-portability";
import { buildSignalDetailJsonLd } from "../src/lib/seo";
import { resolveSignalDossier } from "../src/lib/signal-dossier";
import {
  buildEnrichedSignalFaqEntries,
  buildSignalFactSheet,
} from "../src/lib/signal-intel";
import {
  clearSignalsRepoMemoryCache,
  resolveSignalDetailPayload,
  trimSignalDetailPayloadForClient,
} from "../src/lib/signals-repo";
import { deriveTraditionalDossier } from "../src/lib/zh-convert";
import type { SignalDossierRecord, SignalItem } from "../src/types/signal";
import { createTestD1 } from "./helpers/mock-db";

const CJK_RE = /[\u4e00-\u9fff\u3040-\u30ff]/;

function makeSampleSignal(overrides: Partial<SignalItem> = {}): SignalItem {
  return {
    id: "sig-test0001a",
    slug: "snapinvoice-14k-mrr-sig-test0001a",
    dateKey: "2026-12-10",
    title: "SnapInvoice hits $14.2k MRR with Chrome extension & Stripe",
    titleZh: "SnapInvoice 靠 Chrome 插件与 Stripe 实现 $14.2k MRR",
    titleOrig: "SnapInvoice — $14.2k MRR Chrome extension built with TypeScript and Stripe",
    category: "revenue",
    whatItIs: "Turns freelance receipt screenshots into tax-ready QuickBooks CSV exports.",
    businessSignal: "$19/$39/mo subscription at 88% net profit margin; 120 programmatic SEO pages drive organic signups.",
    indieTakeaway: "Focus on one weekly bookkeeping chore and pair a free SEO mini-tool with paid export.",
    metricsBadge: "$14.2k MRR",
    metricType: "revenue",
    tags: ["#MicroSaaS", "#ChromeExtension", "#Stripe"],
    topics: ["chrome-extension", "stripe", "seo-growth"],
    score: 9.2,
    isTopPick: true,
    sourcePlatform: "trustmrr",
    sourceSublabel: "TrustMRR Verified",
    sourceUrl: "https://trustmrr.com/startup/snapinvoice",
    productUrl: "https://snapinvoice.app",
    publishedAt: "2026-12-10T01:00:00.000Z",
    ...overrides,
  };
}

function makeSampleDossierRecord(signalId: string): SignalDossierRecord {
  const zh = {
    profitabilityVerdict: "已通过 Stripe 实名流水验证盈利，月收 $14.2k MRR 且披露净利率 88%。",
    revenueAndPricing: "$19/$39 两档月付订阅，年化 $170k ARR，导出税表功能设付费墙。",
    userScaleAndTraction: "原帖未披露总注册用户数；按 $29 均价推算约 490 名活跃付费用户。",
    techStackAnalysis: "观察到 Chrome MV3 + TypeScript + Stripe；一人公司推荐 Cloudflare Workers + D1 + Stripe。",
    targetIcpAndTrigger: "北美自由职业者与一人公司在报税季整理收据时产生强烈付费意愿。",
    distributionPlaybook: "依靠 Chrome 商店搜索词与 120 个免费发票格式转换 SEO 页面自然获客。",
    replicationAngles: [
      "切入日本/欧洲增值税合规发票模板本地化版本",
      "为 Shopify 独立站卖家定制月度对账单自动归档插件",
      "增加一次性报税季通行证 $49 承接反订阅用户",
    ],
    risksAndRedFlags: [
      "依赖 Chrome 商店审核与 QuickBooks API 变更规则",
      "OCR 多模态接口若无单月限额易被重度用户拉低毛利",
    ],
    validationChecklist: [
      "分析 Chrome 商店同款发票插件 1~3 星差评",
      "上线单页预售页去 r/freelance 验证 10 名付费意向用户",
      "2 周内仅交付截图识别 + CSV 导出核心路径",
    ],
  };

  return {
    signalId,
    zh,
    "zh-TW": deriveTraditionalDossier(zh),
    en: {
      profitabilityVerdict: "Stripe-verified profitable solo business at $14.2k MRR with a disclosed 88% net profit margin.",
      revenueAndPricing: "$19/$39/mo recurring tiers (~$170k ARR) gating tax-ready QuickBooks CSV exports behind the paywall.",
      userScaleAndTraction: "Exact total signups are undisclosed; dividing $14.2k MRR by ~$29 blended ARPU implies ~490 active paying customers.",
      techStackAnalysis: "Observed stack includes Chrome MV3, TypeScript, and Stripe; a lean solo replica fits Cloudflare Workers + D1 + Stripe.",
      targetIcpAndTrigger: "US freelancers and solo consultants facing quarterly tax filing receipt chaos.",
      distributionPlaybook: "Chrome Web Store organic search plus 120 programmatic SEO free receipt-formatter landing pages.",
      replicationAngles: [
        "Localize for UK/EU VAT or Japanese invoice compliance templates.",
        "Build a dedicated reconciliation add-on for Shopify store owners.",
        "Offer a one-off $49 tax-season pass for anti-subscription buyers.",
      ],
      risksAndRedFlags: [
        "Platform dependency on Chrome Web Store review policy and QuickBooks APIs.",
        "Unthrottled OCR/vision API usage could erode gross margin without monthly caps.",
      ],
      validationChecklist: [
        "Mine 1-to-3-star reviews of existing receipt scanners on Chrome Web Store.",
        "Test a 1-page offer with 10 freelancers on r/freelance before building.",
        "Ship screenshot-to-CSV export in 2 weeks before adding accounting OAuth sync.",
      ],
    },
    ja: {
      profitabilityVerdict: "Stripe連携で検証済みの黒字モデル：月商$14.2k MRR・純利益率88%。",
      revenueAndPricing: "月額$19/$39のサブスク（年商$170k換算）。確定申告用CSV出力に課金ウォールを設定。",
      userScaleAndTraction: "総登録ユーザー数は非公開。単価~$29から逆算すると有料顧客は約490人規模と推定。",
      techStackAnalysis: "確認できた構成はChrome MV3・TypeScript・Stripe。個人開発はCloudflare Workers＋D1が最小構成。",
      targetIcpAndTrigger: "確定申告シーズンに領収書整理に追われる海外フリーランスが最大の課金層。",
      distributionPlaybook: "Chromeウェブストア自然検索と120個の無料SEOツールLPによる広告費ゼロ集客。",
      replicationAngles: [
        "日本のインボイス制度・freee/マネーフォワード連携に特化したローカル版。",
        "越境ECセラー向けの月次領収書自動分類プラグイン。",
      ],
      risksAndRedFlags: [
        "Chromeストア審査や外部会計API仕様変更への依存リスク。",
        "OCR推論コスト増を防ぐため月間処理上限の設計が必須。",
      ],
      validationChecklist: [
        "既存領収書アプリの低評価レビューを調査し未解決の不満を抽出する。",
        "単機能CSV出力MVPを2週間で公開し最初の10人の有料ユーザーを検証する。",
      ],
    },
    metrics: {
      profitabilityStatus: "verified_profitable",
      pricingSummary: "$19/$39/mo",
      userScaleCompact: "~490 paid est.",
      techStackConfirmed: ["Chrome MV3", "TypeScript", "Stripe"],
      techStackRecommended: ["Chrome MV3", "Cloudflare Workers", "D1", "Stripe"],
      mvpWeeks: "1-2w",
      scores: {
        buildSpeed: 5,
        grossMargin: 5,
        distributionEase: 4,
        moatStrength: 4,
      },
      crossVerifiedPlatforms: ["trustmrr", "producthunt"],
      isMilestoneReentry: true,
    },
    sourceVersion: 1,
    updatedAt: "2026-12-10T02:00:00.000Z",
  };
}

describe("Signal Detail Dossier, Founder 4-Vitals & $0 D1 Architecture", () => {
  it("1. answers the 4 core founder questions truthfully across all 4 locales with zero EN CJK leaks", () => {
    const revItem = makeSampleSignal();
    const undisclosedLaunch = makeSampleSignal({
      id: "sig-test0002b",
      category: "launch",
      metricType: "heat",
      sourcePlatform: "producthunt",
      metricsBadge: "▲ 280 PH",
      title: "FocusTab — Minimalist focus timer for makers",
      titleOrig: "FocusTab — Minimalist focus timer for makers",
      whatItIs: "A clean new-tab timer helping remote makers stay in deep work blocks.",
      businessSignal: "Launched on Product Hunt with 280 upvotes; free beta with paid sync planned.",
      indieTakeaway: "Pair with a Chrome Web Store keyword wedge and simple $19 one-off pro pack.",
      topics: ["micro-saas"],
    });

    for (const locale of LOCALES) {
      const resolvedRev = resolveSignalDossier({ locale, item: revItem });
      assert.equal(resolvedRev.vitals.length, 4);
      assert.deepEqual(
        resolvedRev.vitals.map((v) => v.key),
        ["profitability", "revenue", "users", "tech_stack"]
      );
      assert.equal(resolvedRev.metrics.profitabilityStatus, "verified_profitable");
      assert.ok(resolvedRev.metrics.techStackConfirmed.includes("Stripe"));
      assert.ok(resolvedRev.metrics.techStackRecommended.length >= 2);
      assert.ok(resolvedRev.aiMvpPrompt.length > 150);
      assert.ok(resolvedRev.calculatorSeed.unitPriceUsd >= 19);

      const resolvedUndisclosed = resolveSignalDossier({
        locale,
        item: undisclosedLaunch,
      });
      assert.equal(resolvedUndisclosed.metrics.profitabilityStatus, "pre_revenue");
      const usersVital = resolvedUndisclosed.vitals.find((v) => v.key === "users")!;
      assert.ok(usersVital.badge, "Undisclosed user count must carry honest undisclosed note");

      if (locale === "en") {
        assert.equal(
          CJK_RE.test(JSON.stringify(resolvedRev)),
          false,
          "EN resolved dossier must contain zero CJK characters"
        );
        assert.equal(
          CJK_RE.test(JSON.stringify(resolvedUndisclosed)),
          false,
          "EN fallback dossier must contain zero CJK characters"
        );
      }
    }
  });

  it("2. persists signal_dossiers in D1, queries same-topic peers via signal_topics without temp B-tree, and trims client payload", async () => {
    clearSignalsRepoMemoryCache();
    const { executor: d1, sqlite: rawDb } = createTestD1();

    const target = makeSampleSignal({
      id: "sig-topic001",
      sourceUrl: "https://trustmrr.com/startup/target-ext",
      topics: ["chrome-extension", "stripe"],
    });
    const peer1 = makeSampleSignal({
      id: "sig-topic002",
      slug: "peer-ext-one-sig-topic002",
      dateKey: "2026-12-09",
      title: "TabCleaner Pro hits $6k MRR",
      titleZh: "TabCleaner Pro 月入 $6k MRR",
      titleOrig: "TabCleaner Pro hits $6k MRR Chrome extension",
      sourceUrl: "https://trustmrr.com/startup/peer-ext-1",
      topics: ["chrome-extension"],
      score: 8.8,
    });
    const peer2 = makeSampleSignal({
      id: "sig-topic003",
      slug: "peer-ext-two-sig-topic003",
      dateKey: "2026-12-08",
      title: "ClipNote Extension $4.5k MRR",
      titleZh: "ClipNote 插件 $4.5k MRR",
      titleOrig: "ClipNote Chrome extension $4.5k MRR",
      sourceUrl: "https://trustmrr.com/startup/peer-ext-2",
      topics: ["chrome-extension"],
      score: 8.6,
    });
    const unrelatedCat = makeSampleSignal({
      id: "sig-other004",
      slug: "unrelated-ios-sig-other004",
      dateKey: "2026-12-10",
      title: "Fitness iOS App hits $30k MRR",
      titleZh: "健身 iOS App 月入 $30k MRR",
      titleOrig: "Fitness iOS App hits $30k MRR",
      sourceUrl: "https://apps.apple.com/us/app/fitness/id999",
      sourcePlatform: "appstore",
      topics: ["ios-apps"],
      score: 9.6,
    });

    await executeGroupedStatementsInBatches(
      d1,
      [target, peer1, peer2, unrelatedCat].map((rec) =>
        buildSignalUpsertStatements(rec, "id")
      )
    );

    // Upsert deep dossier for target
    const dossierRecord = makeSampleDossierRecord(target.id);
    const upsertRes = await upsertSignalDossiersInBatches(d1, [dossierRecord]);
    assert.equal(upsertRes.written, 1);
    assert.equal(upsertRes.skippedMissingTable, false);

    // Verify EXPLAIN QUERY PLAN for same-topic query uses signal_topics PK without temp B-tree
    const planRows = rawDb
      .prepare(
        `EXPLAIN QUERY PLAN
         SELECT s.id
         FROM signal_topics st
         JOIN signal_items s ON s.id = st.signal_id
         WHERE st.topic_slug = (
           SELECT st0.topic_slug FROM signal_topics st0 WHERE st0.signal_id = ?1 LIMIT 1
         )
           AND st.signal_id != ?1
         ORDER BY st.date_key DESC, st.score DESC
         LIMIT 6`
      )
      .all(target.id) as Array<{ detail?: string }>;
    const planText = planRows.map((r) => r.detail ?? "").join("\n");
    assert.equal(
      /USE TEMP B-TREE/i.test(planText),
      false,
      `Expected zero USE TEMP B-TREE on signal_topics related query, got:\n${planText}`
    );

    // Resolve detail payload for all 4 locales
    for (const locale of LOCALES) {
      const res = await resolveSignalDetailPayload(locale, target.id, { d1 });
      assert.ok(res.status === "ok" || res.status === "redirect");
      assert.equal(res.degraded, false);
      assert.equal(res.payload.relatedScope, "topic");
      assert.equal(res.payload.relatedItems[0]?.id, peer1.id);
      assert.equal(res.payload.relatedItems[1]?.id, peer2.id);
      assert.ok(res.payload.storedDossier?.content?.profitabilityVerdict);

      const resolvedDossier = resolveSignalDossier({
        locale,
        item: res.payload.item,
        benchmark: res.payload.benchmark,
        stored: res.payload.storedDossier,
      });
      assert.equal(resolvedDossier.source, "llm");
      assert.deepEqual(resolvedDossier.metrics.crossVerifiedPlatforms, [
        "trustmrr",
        "producthunt",
      ]);

      // Client payload must strip storedDossier
      const trimmed = trimSignalDetailPayloadForClient(res.payload);
      assert.equal("storedDossier" in trimmed, false);

      // Markdown Twin & JSON-LD FAQ parity
      const md = buildSignalMarkdownTwin({
        siteUrl: "https://radar.aibuildon.com",
        payload: res.payload,
      });
      assert.ok(md.includes(resolvedDossier.content.profitabilityVerdict));
      assert.ok(md.includes(resolvedDossier.content.risksAndRedFlags[0]!));

      const faqs = buildEnrichedSignalFaqEntries(
        locale,
        res.payload.item,
        res.payload.benchmark,
        resolvedDossier
      );
      const jsonLd = buildSignalDetailJsonLd({
        locale,
        item: res.payload.item,
        benchmark: res.payload.benchmark,
        dossier: resolvedDossier,
      });
      const faqNode = jsonLd["@graph"].find(
        (n) => (n as { "@type"?: string })["@type"] === "FAQPage"
      ) as { mainEntity: Array<{ name: string; acceptedAnswer: { text: string } }> };
      assert.equal(faqNode.mainEntity.length, faqs.length);
      assert.equal(faqNode.mainEntity[0]?.name, faqs[0]?.question);
      assert.equal(faqNode.mainEntity[0]?.acceptedAnswer.text, faqs[0]?.answer);

      const facts = buildSignalFactSheet({
        locale,
        item: res.payload.item,
        benchmark: res.payload.benchmark,
        dossier: resolvedDossier,
      });
      assert.ok(facts.some((r) => r.value.includes(resolvedDossier.content.techStackAnalysis)));

      if (locale === "en") {
        assert.equal(CJK_RE.test(md), false, "EN Markdown Twin must contain zero CJK");
        assert.equal(CJK_RE.test(JSON.stringify(jsonLd)), false, "EN JSON-LD must contain zero CJK");
      }
    }
  });

  it("3. gracefully degrades without 503 or degraded flag when signal_dossiers migration is not yet applied", async () => {
    clearSignalsRepoMemoryCache();
    const rawDb = new DatabaseSync(":memory:");
    const initSql = readFileSync(
      resolve(process.cwd(), "migrations/0001_init.sql"),
      "utf8"
    );
    const metaSql = readFileSync(
      resolve(process.cwd(), "migrations/0002_corpus_meta_and_indexes.sql"),
      "utf8"
    );
    rawDb.exec(initSql);
    rawDb.exec(metaSql);
    const d1 = createSqliteD1Executor(rawDb);

    const item = makeSampleSignal({ id: "sig-unmigrated1" });
    await executeGroupedStatementsInBatches(d1, [
      buildSignalUpsertStatements(item, "id"),
    ]);

    const res = await resolveSignalDetailPayload("en", item.id, { d1 });
    assert.ok(res.status === "ok" || res.status === "redirect");
    assert.equal(res.degraded, false);
    assert.equal(res.payload.storedDossier, undefined);

    const writeRes = await upsertSignalDossiersInBatches(d1, [
      makeSampleDossierRecord(item.id),
    ]);
    assert.equal(writeRes.skippedMissingTable, true);
    assert.equal(writeRes.written, 0);

    // Ensure statement parameter count strictly respects D1 limits
    const stmt = buildSignalDossierUpsertStatement(makeSampleDossierRecord(item.id));
    assert.ok((stmt.params?.length ?? 0) <= 10);
  });

  it("4. renders SignalDecisionTools cleanly across all 4 locales without zh-tw-light or EN CJK leaks", () => {
    const toolsSrc = readFileSync(
      resolve(process.cwd(), "src/components/islands/SignalDecisionTools.tsx"),
      "utf8"
    );
    assert.equal(toolsSrc.includes("zh-tw-light"), false);
    assert.equal(toolsSrc.includes("opencc"), false);

    const item = makeSampleSignal();
    for (const locale of LOCALES) {
      const dossier = resolveSignalDossier({ locale, item });
      const copy = getSignalDetailV2Copy(locale);
      const html = renderToString(
        h(SignalDecisionTools, {
          calculatorSeed: dossier.calculatorSeed,
          copy: copy.tools,
        })
      );
      assert.ok(html.includes(copy.tools.calcTitle));
      assert.ok(html.includes(copy.tools.calcPriceLabel));
      if (locale === "en") {
        assert.equal(
          CJK_RE.test(html),
          false,
          "EN SignalDecisionTools must contain zero CJK characters"
        );
      }
    }
  });

  it("5. sanitizes, exports, and restores Local Vault userVerdict & userNote safely", () => {
    const sample = makeSampleSignal({
      userVerdict: "build",
      userNote: "Target JP indie podcasters with one-off credit packs.",
    });

    const clean = sanitizeSavedSignalItem(sample);
    assert.equal(clean?.userVerdict, "build");
    assert.equal(
      clean?.userNote,
      "Target JP indie podcasters with one-off credit packs."
    );

    // Invalid verdict must be stripped safely
    const badVerdict = sanitizeSavedSignalItem({
      ...sample,
      userVerdict: "hacked_verdict",
    });
    assert.equal(badVerdict?.userVerdict, undefined);

    // JSON backup round-trip preserves verdict & note
    const backupJson = serializeSavedSignalsBackup({ [sample.id]: sample });
    const restored = parseAndMergeSavedSignalsBackup(backupJson, {});
    assert.equal(restored.merged[sample.id]?.userVerdict, "build");
    assert.equal(
      restored.merged[sample.id]?.userNote,
      "Target JP indie podcasters with one-off credit packs."
    );

    // Markdown export includes verdict & note across locales
    for (const locale of LOCALES) {
      const md = formatSavedSignalsMarkdown(
        [sample],
        locale,
        "https://radar.aibuildon.com"
      );
      assert.ok(
        md.includes("Target JP indie podcasters with one-off credit packs.")
      );
      if (locale === "en") {
        assert.ok(md.includes("My Verdict"));
        assert.ok(md.includes("Candidate to Build"));
        assert.equal(CJK_RE.test(md), false, "EN saved export must not leak CJK");
      }
    }
  });

  it("6. distillSignalDossier returns usedLlm=true on complete JSON, strips undisclosed placeholders, and derives zh-TW via OpenCC", async () => {
    const prevFetch = globalThis.fetch;
    const prevGemini = process.env.GEMINI_API_KEY;
    const prevCi = process.env.CI;
    const sample = makeSampleSignal();
    const expectedDossier = makeSampleDossierRecord(sample.id);

    setDistillerTimingScaleForTests(0);
    process.env.CI = "true";
    process.env.GEMINI_API_KEY = "test-dossier-key";

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      metrics: {
                        ...expectedDossier.metrics,
                        userScaleCompact: "undisclosed",
                      },
                      zh: expectedDossier.zh,
                      en: expectedDossier.en,
                      ja: expectedDossier.ja,
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )) as typeof fetch;

    try {
      const res = await distillSignalDossier({ item: sample, callIndex: 0 });
      assert.equal(res.usedLlm, true);
      assert.equal(res.dossier.metrics.userScaleCompact, undefined);
      assert.ok(res.dossier["zh-TW"].profitabilityVerdict.includes("驗證"));
      assert.equal(
        CJK_RE.test(JSON.stringify(res.dossier.en)),
        false,
        "EN LLM dossier output must be strictly CJK-free"
      );
    } finally {
      globalThis.fetch = prevFetch;
      if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevGemini;
      if (prevCi === undefined) delete process.env.CI;
      else process.env.CI = prevCi;
      setDistillerTimingScaleForTests(1);
    }
  });

  it("7. fetchOfflineDossierEvidence extracts verified HTML/header tech fingerprints and rejects private SSRF URLs", async () => {
    const prevFetch = globalThis.fetch;
    let fetchCalls = 0;

    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return new Response(
        `<!doctype html><html><head><title>SnapInvoice — Receipt OCR</title><meta name="description" content="Trusted by 12,000+ freelancers for $19/mo."><script src="https://js.stripe.com/v3/"></script></head><body><div id="__NEXT_DATA__">{}</div><p>Trusted by 12,000+ freelancers at $19/mo.</p></body></html>`,
        {
          status: 200,
          headers: {
            "content-type": "text/html; charset=utf-8",
            "cf-ray": "9abc1234-SJC",
          },
        }
      );
    }) as typeof fetch;

    try {
      // Private/loopback URL must be blocked with 0 fetch calls
      const blocked = await fetchOfflineDossierEvidence({
        sourcePlatform: "producthunt",
        sourceUrl: "http://127.0.0.1:8080/internal",
        productUrl: "http://169.254.169.254/latest/meta-data",
      });
      assert.equal(fetchCalls, 0);
      assert.deepEqual(blocked.observedTechStack, []);

      // Public product site detects Next.js + Stripe + Cloudflare + social proof
      const ev = await fetchOfflineDossierEvidence({
        sourcePlatform: "trustmrr",
        sourceUrl: "https://trustmrr.com/startup/snapinvoice",
        productUrl: "https://snapinvoice.app",
      });
      assert.equal(fetchCalls, 1);
      assert.ok(ev.observedTechStack.includes("Next.js"));
      assert.ok(ev.observedTechStack.includes("Stripe"));
      assert.ok(ev.observedTechStack.includes("Cloudflare"));
      assert.ok(ev.contextSnippet.includes("12,000+ freelancers"));
    } finally {
      globalThis.fetch = prevFetch;
    }
  });
});
