import "./helpers/env-guard";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import { LOCALES, type Locale } from "../src/i18n/config";
import { getSignalDetailV2Copy } from "../src/i18n/signal-detail-copy";
import {
  buildSignalUpsertStatements,
  executeGroupedStatementsInBatches,
  upsertSignalDossiersInBatches,
} from "../src/lib/d1-write-helpers";
import { EDGE_CACHE_SCHEMA_VERSION } from "../src/lib/edge-cache";
import {
  buildLlmsFullTxt,
  buildLlmsTxt,
  buildSignalMarkdownTwin,
  type LlmsDossierSummary,
} from "../src/lib/feeds";
import {
  buildEdgeWarmupUrls,
  buildIndexNowUrlList,
  collectSignalDetailPurgePaths,
  collectWebDeployStaticPurgePaths,
} from "../src/lib/revalidate";
import {
  buildPublisherOrganization,
  buildSignalDetailJsonLd,
  buildSignalDetailMetadata,
  buildStaticDocJsonLd,
  buildWeeklyRevenueJsonLd,
  buildWeeklyRevenueMetadata,
} from "../src/lib/seo";
import { resolveSignalDossier } from "../src/lib/signal-dossier";
import {
  buildEnrichedSignalFaqEntries,
  type SignalBenchmarkStats,
} from "../src/lib/signal-intel";
import {
  buildSitemapShardEntriesFromData,
  renderSitemapUrlsetXml,
} from "../src/lib/sitemaps";
import { deriveTraditionalDossier } from "../src/lib/zh-convert";
import { pullSnapshotFromD1 } from "../scripts/pull-d1-build-snapshot";
import { runPostDeployPublish } from "../scripts/post-deploy-publish";
import type { SignalDossierRecord, SignalItem } from "../src/types/signal";
import {
  installFetchMock,
  jsonResponse,
  resetOfflineTestGuard,
} from "./helpers/env-guard";
import { createTestD1 } from "./helpers/mock-db";

const CJK_RE =
  /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af\uff00-\uffef]/;

function makeSignal(overrides: Partial<SignalItem> = {}): SignalItem {
  return {
    id: "sig-seo2026a",
    slug: "snapinvoice-14k-mrr-sig-seo2026a",
    dateKey: "2026-12-10",
    title: "SnapInvoice — Receipt OCR SaaS",
    titleZh: "SnapInvoice 收据 OCR 插件",
    titleOrig: "SnapInvoice — Receipt OCR SaaS",
    category: "revenue",
    whatItIs:
      "Converts freelance receipt screenshots into tax-ready QuickBooks CSV files automatically.",
    businessSignal:
      "$14.2k MRR verified on Stripe with $19/$39 monthly tiers and 88% net margin.",
    indieTakeaway:
      "Target one weekly bookkeeping pain and capture organic demand via free SEO converters.",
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
    discussionUrl: "https://news.ycombinator.com/item?id=999999",
    publishedAt: "2026-12-10T01:30:00.000Z",
    ...overrides,
  };
}

function makeBenchmark(): SignalBenchmarkStats {
  return {
    corpusSize: 420,
    peerCount: 38,
    peerRevenueCount: 16,
    peerAvgScore: 7.9,
    higherOrEqualRank: 12,
    topPercentile: 3,
    primaryTopicSlug: "chrome-extension",
  };
}

function makeDossierRecord(signalId: string): SignalDossierRecord {
  const zh = {
    profitabilityVerdict:
      "已通过 Stripe 实名流水验证盈利，月收 $14.2k MRR 且披露净利率 88%。",
    revenueAndPricing:
      "$19/$39 两档月付订阅，年化 $170k ARR，税表 CSV 导出设为付费墙。",
    userScaleAndTraction:
      "按 $29 均价反推约 490 名活跃付费订阅客户，月流失率低于 4%。",
    techStackAnalysis:
      "已观测 Chrome MV3 + TypeScript + Stripe；一人公司推荐 Cloudflare Workers + D1。",
    targetIcpAndTrigger:
      "北美自由职业者在报税季整理杂乱收据时立刻产生付费意愿。",
    distributionPlaybook:
      "Chrome 商店长尾搜索词 + 120 个免费发票格式转换 SEO 着陆页。",
    replicationAngles: [
      "面向日本发票制度与 freee 会计软件的本地化版本",
      "增加 $49 一次性报税季通行证承接反订阅用户",
    ],
    risksAndRedFlags: [
      "依赖 Chrome 商店审核与 QuickBooks 接口规则变动",
      "OCR 多模态推理需要设置月度额度上限以保护毛利",
    ],
    validationChecklist: [
      "拆解 Chrome 商店竞品 1~3 星差评里的导出失败诉求",
      "在 r/freelance 面向 10 名自由职业者预售验证付费意愿",
      "2 周内先交付截图识别 + CSV 导出核心闭环",
    ],
  };

  return {
    signalId,
    zh,
    "zh-TW": deriveTraditionalDossier(zh),
    en: {
      profitabilityVerdict:
        "Stripe-verified profitable solo SaaS at $14.2k MRR with a disclosed 88% net profit margin.",
      revenueAndPricing:
        "$19/$39/mo recurring plans (~$170k ARR) gating tax-ready QuickBooks CSV exports behind the paywall.",
      userScaleAndTraction:
        "Implies ~490 active paying customers at ~$29 blended ARPU with sub-4% monthly churn.",
      techStackAnalysis:
        "Observed Chrome MV3, TypeScript, and Stripe; lean solo stack fits Cloudflare Workers + D1.",
      targetIcpAndTrigger:
        "US freelancers organizing quarterly tax receipts under filing deadlines.",
      distributionPlaybook:
        "Chrome Web Store organic keywords plus 120 programmatic SEO free receipt-converter pages.",
      replicationAngles: [
        "Localize for UK/EU VAT or Japanese Qualified Invoice templates.",
        "Offer a $49 one-off tax-season pass for anti-subscription buyers.",
      ],
      risksAndRedFlags: [
        "Platform exposure to Chrome Web Store reviews and QuickBooks API updates.",
        "Unthrottled OCR inference could compress margins without monthly tier caps.",
      ],
      validationChecklist: [
        "Audit 1-to-3-star reviews of competing receipt scanners on Chrome Web Store.",
        "Pre-sell a 1-page offer to 10 freelancers in r/freelance before coding.",
        "Ship screenshot-to-CSV export within 2 weeks before building accounting OAuth sync.",
      ],
    },
    ja: {
      profitabilityVerdict:
        "Stripe連携で検証済みの黒字モデル：月商$14.2k MRR・純利益率88%。",
      revenueAndPricing:
        "月額$19/$39のサブスク（年商$170k換算）。確定申告用CSV出力に課金ウォールを設置。",
      userScaleAndTraction:
        "単価約$29から逆算し有料顧客は約490人規模。月次解約率は4%未満。",
      techStackAnalysis:
        "確認済み技術はChrome MV3・TypeScript・Stripe。個人開発はCloudflare Workers＋D1が最適。",
      targetIcpAndTrigger:
        "確定申告前の領収書整理に追われる海外フリーランスが主要課金層。",
      distributionPlaybook:
        "Chromeウェブストア自然検索と120個の無料SEOツールページで広告費ゼロ集客。",
      replicationAngles: [
        "日本のインボイス制度・freee連携に特化したローカル版。",
        "サブスク疲れ層向けの$49買い切り確定申告パス。",
      ],
      risksAndRedFlags: [
        "Chromeストア審査や外部会計API仕様変更への依存リスク。",
        "OCR推論コスト増を防ぐ月間上限の設計が必須。",
      ],
      validationChecklist: [
        "既存領収書拡張の低評価レビューから出力エラーの不満を抽出する。",
        "単機能CSV出力MVPを2週間で公開し最初の10人の課金意欲を検証する。",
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
    },
    sourceVersion: 1,
    updatedAt: "2026-12-15T06:00:00.000Z",
  };
}

describe("SEO & GEO Post-Dossier Upgrade Suite", () => {
  it("1. enriches signal detail metadata, OpenGraph article tags, and entity-graph JSON-LD across all 4 locales with 0 EN CJK leaks", () => {
    const item = makeSignal();
    const benchmark = makeBenchmark();
    const dossierRec = makeDossierRecord(item.id);

    for (const locale of LOCALES) {
      const localizedItem: SignalItem =
        locale === "zh"
          ? {
              ...item,
              title: "SnapInvoice 收据 OCR 插件",
              whatItIs: "把自由职业者收据截图自动转成报税 CSV。",
              businessSignal: "Stripe 验证 $14.2k MRR。",
              indieTakeaway: "切入单一报税痛点并用免费工具引流。",
            }
          : item;
      const dossier = resolveSignalDossier({
        locale,
        item: localizedItem,
        benchmark,
        stored: {
          content: dossierRec[locale],
          metrics: dossierRec.metrics,
          updatedAt: dossierRec.updatedAt,
        },
      });

      const meta = buildSignalDetailMetadata({
        locale,
        item: localizedItem,
        benchmark,
        dossier,
      });

      // High-intent modifier appended on concise title + clean dossier description
      assert.ok(meta.title.includes("[$14.2k MRR]"));
      assert.ok(meta.title.includes("—"), `Expected intent modifier in ${locale} title: ${meta.title}`);
      assert.ok(meta.description.length <= (locale === "en" ? 210 : 155));
      assert.ok(meta.openGraph.alternateLocales?.length === 3);
      assert.equal(meta.openGraph.article?.publishedTime, "2026-12-10T01:30:00.000Z");
      assert.equal(meta.openGraph.article?.modifiedTime, "2026-12-15T06:00:00.000Z");
      assert.ok(meta.openGraph.article?.section);
      assert.ok(meta.openGraph.article?.tags?.includes("Stripe"));

      // Entity-graph JSON-LD with aligned 4-item BreadcrumbList + speakable + encoding + mentions + citation
      const jsonLd = buildSignalDetailJsonLd({
        locale,
        item: localizedItem,
        benchmark,
        dossier,
      });
      assert.equal(jsonLd["@graph"].length, 4);

      const websiteNode = jsonLd["@graph"][0] as {
        publisher: { publishingPrinciples: string; knowsAbout: string[] };
      };
      assert.equal(
        websiteNode.publisher.publishingPrinciples,
        `https://radar.aibuildon.com/${locale}/about`
      );
      assert.ok(websiteNode.publisher.knowsAbout.includes("Micro-SaaS"));

      const breadcrumbNode = jsonLd["@graph"][1] as {
        itemListElement: Array<{ position: number; name: string; item: string }>;
      };
      assert.equal(breadcrumbNode.itemListElement.length, 4);
      assert.equal(
        breadcrumbNode.itemListElement[2]?.item,
        `https://radar.aibuildon.com/${locale}/topic/chrome-extension`
      );

      const articleNode = jsonLd["@graph"][2] as {
        datePublished: string;
        dateModified: string;
        isAccessibleForFree: boolean;
        keywords?: string;
        encoding?: { encodingFormat: string; contentUrl: string };
        speakable?: { cssSelector: string[] };
        about?: { "@type": string; softwareRequirements?: string };
        mentions?: Array<{ name: string; url?: string }>;
        citation?: string[];
      };
      assert.equal(articleNode.datePublished, "2026-12-10T01:30:00.000Z");
      assert.equal(articleNode.dateModified, "2026-12-15T06:00:00.000Z");
      assert.equal(articleNode.isAccessibleForFree, true);
      assert.equal(articleNode.encoding?.encodingFormat, "text/markdown");
      assert.ok(articleNode.encoding?.contentUrl.endsWith(".md"));
      assert.ok(articleNode.speakable?.cssSelector.includes("#founder-vitals"));
      assert.ok(articleNode.speakable?.cssSelector.includes("#teardown"));
      assert.equal(articleNode.about?.["@type"], "SoftwareApplication");
      assert.ok(articleNode.about?.softwareRequirements?.includes("Stripe"));
      assert.ok(articleNode.mentions?.some((m) => m.name === "TypeScript"));
      assert.ok(
        articleNode.citation?.includes("https://news.ycombinator.com/item?id=999999")
      );

      // Symmetric 4-locale LLM FAQ parity: zh, zh-TW, ja, and en all include benchmark percentile & mvpWeeks!
      const faqs = buildEnrichedSignalFaqEntries(
        locale,
        localizedItem,
        benchmark,
        dossier
      );
      assert.equal(faqs.length, 3);
      assert.ok(
        faqs[0]!.answer.includes("3%"),
        `${locale} LLM FAQ #1 must include corpus percentile`
      );
      assert.ok(
        faqs[1]!.answer.includes("1-2w"),
        `${locale} LLM FAQ #2 must include solo MVP build window`
      );

      if (locale === "en") {
        assert.equal(CJK_RE.test(JSON.stringify(meta)), false, "EN metadata must have 0 CJK");
        assert.equal(CJK_RE.test(JSON.stringify(jsonLd)), false, "EN JSON-LD must have 0 CJK");
        assert.equal(CJK_RE.test(JSON.stringify(faqs)), false, "EN FAQs must have 0 CJK");
      }
    }

    // Pain-point entity emits Thing (not SoftwareApplication), while ai_trend GitHub emits DeveloperApplication
    const painLd = buildSignalDetailJsonLd({
      locale: "en",
      item: makeSignal({ category: "pain_point", metricType: "pain" }),
    });
    assert.equal(
      (painLd["@graph"][2] as { about?: { "@type": string } }).about?.["@type"],
      "Thing"
    );

    const ossLd = buildSignalDetailJsonLd({
      locale: "en",
      item: makeSignal({
        category: "ai_trend",
        sourcePlatform: "github",
        sourceUrl: "https://github.com/acme/agent-cli",
        productUrl: "https://github.com/acme/agent-cli",
      }),
    });
    assert.equal(
      (ossLd["@graph"][2] as { about?: { applicationCategory?: string } }).about
        ?.applicationCategory,
      "DeveloperApplication"
    );

    // AboutPage links mainEntity to Organization #organization
    const aboutLd = buildStaticDocJsonLd({
      locale: "en",
      page: "about",
      title: "About",
      description: "Methodology",
      breadcrumbLabel: "About",
    });
    assert.deepEqual(
      (aboutLd["@graph"][2] as { mainEntity?: { "@id": string } }).mainEntity,
      { "@id": "https://radar.aibuildon.com/#organization" }
    );
    const org = buildPublisherOrganization("https://radar.aibuildon.com");
    assert.equal(org.publishingPrinciples, "https://radar.aibuildon.com/en/about");
  });

  it("2. achieves full HTML <-> Markdown Twin parity and enriches llms.txt & llms-full.txt across all 4 locales", () => {
    const item = makeSignal();
    const peer = makeSignal({
      id: "sig-peer2026b",
      slug: "tabcleaner-6k-mrr-sig-peer2026b",
      title: "TabCleaner Pro",
      metricsBadge: "$6k MRR",
      score: 8.6,
    });
    const benchmark = makeBenchmark();
    const dossierRec = makeDossierRecord(item.id);
    const dossierMetaById: Record<string, LlmsDossierSummary> = {
      [item.id]: {
        profitabilityStatus: dossierRec.metrics.profitabilityStatus,
        pricingSummary: dossierRec.metrics.pricingSummary,
        userScaleCompact: dossierRec.metrics.userScaleCompact,
        techStackConfirmed: dossierRec.metrics.techStackConfirmed,
        mvpWeeks: dossierRec.metrics.mvpWeeks,
        updatedAt: dossierRec.updatedAt,
      },
    };
    const weeklyReports = [
      { weekKey: "2026-W50", startDate: "2026-12-07", endDate: "2026-12-13" },
    ];

    for (const locale of LOCALES) {
      const v2 = getSignalDetailV2Copy(locale);
      const md = buildSignalMarkdownTwin({
        siteUrl: "https://radar.aibuildon.com",
        payload: {
          locale,
          storageMode: "d1",
          item,
          benchmark,
          relatedItems: [peer],
          relatedScope: "topic",
          primaryTopicSlug: "chrome-extension",
          storedDossier: {
            content: dossierRec[locale],
            metrics: dossierRec.metrics,
            updatedAt: dossierRec.updatedAt,
          },
          tools: [],
          hubDirectory: { topics: [], sources: [] },
          latestDateKey: "2026-12-15",
        },
      });

      assert.ok(md.startsWith("# [$14.2k MRR] "));
      assert.ok(md.includes(dossierRec[locale].profitabilityVerdict));
      assert.ok(md.includes(dossierRec[locale].userScaleAndTraction));
      assert.ok(md.includes(v2.scoreDims.buildSpeed));
      assert.ok(md.includes("5/5"));
      assert.ok(md.includes("TabCleaner Pro"));
      assert.ok(md.includes("2026-12-15"));

      const llms = buildLlmsTxt({
        siteUrl: "https://radar.aibuildon.com",
        hubDirectory: { topics: [], sources: [] },
        availableDates: ["2026-12-15"],
        weeklyReports,
        featuredSignals: [item, peer],
        locale,
      });
      assert.ok(llms.includes(`/${locale}/submit`));
      assert.ok(llms.includes(`/${locale}/signal/${item.slug}.md`));

      const llmsFull = buildLlmsFullTxt({
        siteUrl: "https://radar.aibuildon.com",
        latestDateKey: "2026-12-15",
        overview: {
          dateKey: "2026-12-15",
          scannedCount: 120,
          selectedCount: 15,
          estimatedReadMinutes: 5,
          summaryNote: "Summary note",
        },
        items: [item],
        hubDirectory: { topics: [], sources: [] },
        weeklyReports,
        dossierMetaById,
        locale,
      });
      assert.ok(llmsFull.includes(`/${locale}/reports/weekly-revenue.md`));
      assert.ok(llmsFull.includes("Chrome MV3"));
      assert.ok(llmsFull.includes("1-2w"));
      if (locale !== "en") {
        assert.equal(
          llmsFull.includes("**Product URL**:"),
          false,
          `${locale} llms-full.txt must localize Product URL label`
        );
      }

      if (locale === "en") {
        assert.equal(CJK_RE.test(md), false, "EN Markdown Twin must have 0 CJK");
        assert.equal(CJK_RE.test(llms), false, "EN llms.txt must have 0 CJK");
        assert.equal(CJK_RE.test(llmsFull), false, "EN llms-full.txt must have 0 CJK");
      }
    }

    // Verify Signal Detail Astro page renders checklist, <time>, HTTP Link header, and BaseLayout emits article:* + llms.txt link
    const detailAstro = readFileSync(
      resolve(process.cwd(), "src/pages/[locale]/signal/[id].astro"),
      "utf8"
    );
    assert.ok(detailAstro.includes('id="validation-checklist"'));
    assert.ok(detailAstro.includes('rel="alternate"; type="text/markdown"'));
    assert.ok(detailAstro.includes("<time datetime="));

    const baseLayout = readFileSync(
      resolve(process.cwd(), "src/layouts/BaseLayout.astro"),
      "utf8"
    );
    assert.ok(baseLayout.includes('property="article:modified_time"'));
    assert.ok(baseLayout.includes('property="og:locale:alternate"'));
    assert.ok(baseLayout.includes('type="text/plain"'));
  });

  it("3. pulls signal_dossiers metadata offline into BuildSnapshot and emits accurate dossier <lastmod> in Sitemap XML", async () => {
    const { executor: d1 } = createTestD1();
    const item = makeSignal();
    const dossierRec = makeDossierRecord(item.id);

    await executeGroupedStatementsInBatches(d1, [
      buildSignalUpsertStatements(
        {
          id: item.id,
          dateKey: item.dateKey,
          titleZh: item.titleZh,
          titleOrig: item.titleOrig,
          category: item.category,
          whatItIs: item.whatItIs,
          businessSignal: item.businessSignal,
          indieTakeaway: item.indieTakeaway,
          metricsBadge: item.metricsBadge,
          metricType: item.metricType,
          tags: item.tags,
          topics: item.topics,
          seoSlug: item.slug,
          translations: {
            en: {
              title: item.title,
              whatItIs: item.whatItIs,
              businessSignal: item.businessSignal,
              indieTakeaway: item.indieTakeaway,
              metricsBadge: item.metricsBadge,
              tags: item.tags,
            },
          },
          score: item.score,
          isTopPick: item.isTopPick,
          sourcePlatform: item.sourcePlatform,
          sourceSublabel: item.sourceSublabel,
          sourceUrl: item.sourceUrl,
          publishedAt: item.publishedAt,
        },
        "id"
      ),
    ]);
    await d1.run(
      `INSERT INTO daily_stats (date_key, scanned_count, selected_count, estimated_read_minutes, summary_note, summary_translations_json)
       VALUES (?1, 100, 10, 5, 'summary', '{}')`,
      [item.dateKey]
    );
    await upsertSignalDossiersInBatches(d1, [dossierRec]);

    const snap = await pullSnapshotFromD1(d1);
    assert.ok(snap);
    assert.equal(
      snap.dossierMetaById?.[item.id]?.profitabilityStatus,
      "verified_profitable"
    );
    assert.deepEqual(snap.dossierMetaById?.[item.id]?.techStackConfirmed, [
      "Chrome MV3",
      "TypeScript",
      "Stripe",
    ]);

    const idxEntry = snap.indexableSignals?.find((e) => e.id === item.id);
    assert.equal(idxEntry?.updatedAt, "2026-12-15T06:00:00.000Z");

    const entries = buildSitemapShardEntriesFromData({
      rawShard: "signals-0.xml",
      siteUrl: "https://radar.aibuildon.com",
      dates: snap.availableDates,
      hubIndex: snap.hubDirectory,
      indexableSignals: snap.indexableSignals ?? [],
    });
    assert.ok(entries && entries.length === LOCALES.length);
    const xml = renderSitemapUrlsetXml(entries);
    assert.ok(
      xml.includes("<lastmod>2026-12-15T06:00:00.000Z</lastmod>"),
      "Sitemap <lastmod> must reflect newer signal_dossiers.updated_at"
    );
  });

  it("4. localizes Weekly Revenue Dataset JSON-LD with CC-BY license and verifies robots.txt, cache v12, warmup .md, IndexNow & web-only purge", async () => {
    const sampleSignal = makeSignal();
    const fakeReport = {
      weekKey: "2026-W50",
      startDate: "2026-12-07",
      endDate: "2026-12-13",
      activeDays: 7,
      updatedAt: "2026-12-14T02:00:00.000Z",
      summary: {
        totalRevenueSignals: 10,
        disclosedUsdCount: 8,
        stripeVerifiedCount: 5,
        marketplaceVerifiedCount: 2,
        selfReportedCount: 1,
        appStoreCount: 2,
        totalNormalizedMonthlyUsd: 120000,
        medianMonthlyUsd: 9500,
        topMonthlyUsd: 45000,
        topTopicSlug: "chrome-extension" as const,
      },
      allEntries: [],
      indieEntries: [
        {
          signal: sampleSignal,
          signalId: sampleSignal.id,
          dateKey: sampleSignal.dateKey,
          sourcePlatform: sampleSignal.sourcePlatform,
          verificationTier: "stripe_verified" as const,
          revenueTier: "indie" as const,
          normalizedMonthlyUsd: 14200,
          profitUsd: 12496,
          topics: ["chrome-extension" as const],
        },
      ],
      scaleEntries: [],
      appStoreEntries: [],
      topicBreakdown: [
        {
          slug: "chrome-extension" as const,
          count: 4,
          totalMonthlyUsd: 40000,
          topSignalId: sampleSignal.id,
        },
      ],
      editorial: {
        headlineSummary: "Weekly verified Micro-SaaS revenue highlights.",
        keyTrends: ["Trend 1"],
        methodologyNote: "Verified revenue only.",
        faqs: [{ question: "How verified?", answer: "Via Stripe & P&L." }],
      },
      editorialSource: "llm" as const,
    };

    for (const locale of LOCALES) {
      const meta = buildWeeklyRevenueMetadata({
        locale: locale as Locale,
        report: fakeReport as never,
        isLatestLanding: true,
      });
      assert.equal(meta.openGraph.article?.modifiedTime, "2026-12-14T02:00:00.000Z");
      assert.equal(meta.openGraph.alternateLocales?.length, 3);

      const ld = buildWeeklyRevenueJsonLd({
        locale: locale as Locale,
        report: fakeReport as never,
        isLatestLanding: true,
      });
      const dataset = ld["@graph"].find(
        (n) => (n as { "@type"?: string })["@type"] === "Dataset"
      ) as { name: string; license?: string; measurementTechnique: string };
      assert.equal(dataset.license, "https://creativecommons.org/licenses/by/4.0/");
      if (locale === "zh") {
        assert.ok(dataset.name.includes("数据集"));
        assert.ok(dataset.measurementTechnique.includes("Stripe 实名验证"));
      }
      if (locale === "en") {
        assert.equal(CJK_RE.test(JSON.stringify(ld)), false);
      }
    }

    // Robots.txt expanded AI bots
    const robotsTxt = readFileSync(
      resolve(process.cwd(), "public/robots.txt"),
      "utf8"
    );
    for (const bot of [
      "GoogleOther",
      "Amazonbot",
      "Meta-ExternalAgent",
      "MistralAI-User",
    ]) {
      assert.ok(robotsTxt.includes(`User-agent: ${bot}`), `Missing ${bot} in robots.txt`);
    }

    // Edge cache schema bumped to v16 for zero-CJK EN & zh-TW disambiguation cutover
    assert.equal(EDGE_CACHE_SCHEMA_VERSION, "16");

    // Static web-deploy purge includes sitemaps & llms*.txt + feed.xml
    const webStaticPaths = collectWebDeployStaticPurgePaths();
    assert.ok(webStaticPaths.includes("/sitemap.xml"));
    assert.ok(webStaticPaths.includes("/llms.txt"));
    assert.ok(webStaticPaths.includes("/en/llms-full.txt"));
    assert.ok(webStaticPaths.includes("/zh/feed.xml"));

    // Signal detail purge helper expands HTML + .md + /md/... Twins across 4 locales
    const sigPurge = collectSignalDetailPurgePaths([sampleSignal.slug!]);
    assert.equal(sigPurge.length, LOCALES.length * 3);
    assert.ok(sigPurge.includes(`/en/signal/${sampleSignal.slug}.md`));
    assert.ok(sigPurge.includes(`/md/en/signal/${sampleSignal.slug}`));

    // IndexNow accepts extraSignalSlugs & pushes only indexable >= 8.0 daily signals (never < 8.0 noindex items)
    const idxUrls = buildIndexNowUrlList({
      siteUrl: "https://radar.aibuildon.com",
      dateKey: "2026-12-15",
      items: [
        { ...sampleSignal, score: 8.2 },
        {
          ...sampleSignal,
          id: "sig-thin70",
          slug: "thin-item-sig-thin70",
          score: 7.0,
        },
      ],
      extraSignalSlugs: ["extra-dossier-sig-extra99"],
    });
    assert.ok(
      idxUrls.includes(
        `https://radar.aibuildon.com/en/signal/${sampleSignal.slug}`
      )
    );
    assert.equal(
      idxUrls.some((u) => u.includes("sig-thin70")),
      false
    );
    assert.ok(
      idxUrls.includes(
        "https://radar.aibuildon.com/zh/signal/extra-dossier-sig-extra99"
      )
    );

    // Warmup URLs include top EN/ZH .md twins
    const warmUrls = buildEdgeWarmupUrls({
      siteUrl: "https://radar.aibuildon.com",
      dateKey: "2026-12-15",
      items: [sampleSignal],
    });
    assert.ok(
      warmUrls.includes(
        `https://radar.aibuildon.com/en/signal/${sampleSignal.slug}.md`
      )
    );
    assert.ok(
      warmUrls.includes(
        `https://radar.aibuildon.com/zh/signal/${sampleSignal.slug}.md`
      )
    );

    // --web-only post-publish also flushes recent signal detail HTML & .md from Cloudflare Zone CDN with 0 D1 writes
    resetOfflineTestGuard();
    const { executor: d1 } = createTestD1();
    await executeGroupedStatementsInBatches(d1, [
      buildSignalUpsertStatements(
        {
          id: sampleSignal.id,
          dateKey: sampleSignal.dateKey,
          titleZh: sampleSignal.titleZh,
          titleOrig: sampleSignal.titleOrig,
          category: sampleSignal.category,
          whatItIs: sampleSignal.whatItIs,
          businessSignal: sampleSignal.businessSignal,
          indieTakeaway: sampleSignal.indieTakeaway,
          metricsBadge: sampleSignal.metricsBadge,
          metricType: sampleSignal.metricType,
          tags: sampleSignal.tags,
          topics: sampleSignal.topics,
          seoSlug: sampleSignal.slug,
          score: sampleSignal.score,
          isTopPick: sampleSignal.isTopPick,
          sourcePlatform: sampleSignal.sourcePlatform,
          sourceSublabel: sampleSignal.sourceSublabel,
          sourceUrl: sampleSignal.sourceUrl,
          publishedAt: sampleSignal.publishedAt,
        },
        "id"
      ),
    ]);
    await d1.run(
      `INSERT INTO daily_stats (date_key, scanned_count, selected_count, estimated_read_minutes, summary_note, summary_translations_json)
       VALUES (?1, 100, 10, 5, 'summary', '{}')`,
      [sampleSignal.dateKey]
    );

    const purgedFiles: string[] = [];
    const fetchMock = installFetchMock((url, _init, call) => {
      if (url.includes("/purge_cache")) {
        const body = JSON.parse(call.bodyText || "{}") as { files?: string[] };
        purgedFiles.push(...(body.files ?? []));
        return jsonResponse({ success: true });
      }
      return jsonResponse({ ok: true });
    });
    try {
      await runPostDeployPublish({
        webOnly: true,
        siteUrl: "https://radar.aibuildon.com",
        zoneId: "9362832a87915c51051ce6d7ac8bc992",
        d1,
        env: { CF_CACHE_PURGE_TOKEN: "tok_test" },
        fetchImpl: globalThis.fetch,
        sleep: async () => {},
        logger: () => {},
      });
      assert.ok(
        purgedFiles.includes(
          `https://radar.aibuildon.com/en/signal/${sampleSignal.slug}`
        )
      );
      assert.ok(
        purgedFiles.includes(
          `https://radar.aibuildon.com/zh/signal/${sampleSignal.slug}.md`
        )
      );
    } finally {
      fetchMock.restore();
    }
  });
});
