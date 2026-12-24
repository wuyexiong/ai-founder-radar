import "./helpers/env-guard";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { LOCALES } from "../src/i18n/config";
import { buildBoardIslandCopy } from "../src/i18n/island-copy";
import { sanitizeSearchQueryPreview } from "../src/lib/analytics";
import { buildSignalUpsertStatements } from "../src/lib/d1-write-helpers";
import {
  buildRelaxedFts5MatchQuery,
  buildSafeFts5MatchQuery,
  extractIndexableDomainTokens,
  normalizeDomainLikeSearchQuery,
} from "../src/lib/fts";
import { localizeSourceSublabel } from "../src/lib/localize-sublabel";
import { searchSignalsCorpus } from "../src/lib/signals-repo";
import {
  approveAndPublishSubmission,
  buildIpRootDomainCounts,
  classifySubmissionAuthenticity,
  type ProductSubmissionRecord,
  rescuePendingNewsletterConfirmations,
} from "../src/lib/submission-review";
import {
  installFetchMock,
  jsonResponse,
  resetOfflineTestGuard,
} from "./helpers/env-guard";
import { createTestD1 } from "./helpers/mock-db";

const HAS_CJK_RE =
  /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/;

describe("Wave 6 Sprint 2: Domain Search, Empty-State Submit Hook, Submission Review & Pending Email Rescue", () => {
  beforeEach(() => {
    resetOfflineTestGuard();
  });

  afterEach(() => {
    resetOfflineTestGuard();
  });

  it("1. extracts custom product domain tokens into FTS5 and prevents .com TLD false-positive OR blowups", async () => {
    assert.deepEqual(
      extractIndexableDomainTokens("https://www.magicspeak.app/pricing"),
      ["magicspeak.app", "magicspeak"]
    );
    assert.deepEqual(
      extractIndexableDomainTokens("https://github.com/browser-use/web-ui"),
      ["browser-use", "web-ui"]
    );
    assert.deepEqual(
      extractIndexableDomainTokens("https://trustmrr.com/startup/directroles"),
      ["directroles"]
    );
    // Generic Reddit thread does not pollute brand tokens with 'reddit'
    assert.deepEqual(
      extractIndexableDomainTokens(
        "https://www.reddit.com/r/SaaS/comments/abc/hello/"
      ),
      []
    );

    // Domain query normalization strips protocol, www, and TLD noise
    assert.equal(
      normalizeDomainLikeSearchQuery("https://www.pwfauth.com/login").trim(),
      "pwfauth"
    );
    assert.equal(buildSafeFts5MatchQuery("pwfauth.com/"), '"pwfauth"*');
    assert.equal(
      buildRelaxedFts5MatchQuery("pwfauth.com/"),
      null,
      "Single-brand domain lookup must NOT expand .com into 'OR \"com\"*' matching 'company'"
    );

    const d1 = createTestD1();
    const stmtsA = buildSignalUpsertStatements(
      {
        id: "sig-aaa111222333",
        dateKey: "2026-12-24",
        titleZh: "面向企业的合规身份网关",
        titleOrig: "Enterprise Compliance Gateway",
        category: "launch",
        whatItIs: "A zero-trust software company serving global community teams.",
        businessSignal: "Commercial SaaS pricing from $49/mo.",
        indieTakeaway: "Focus on B2B company compliance workflows.",
        metricsBadge: "PH #2",
        metricType: "heat",
        tags: ["#SaaS"],
        translations: {
          en: {
            title: "Enterprise Compliance Gateway",
            whatItIs:
              "A zero-trust software company serving global community teams.",
            businessSignal: "Commercial SaaS pricing from $49/mo.",
            indieTakeaway: "Focus on B2B company compliance workflows.",
            metricsBadge: "PH #2",
            tags: ["#SaaS"],
          },
          _meta: { productUrl: "https://magicspeak.app/" },
        },
        score: 8.4,
        isTopPick: false,
        sourcePlatform: "producthunt",
        sourceSublabel: "PH Top #2",
        sourceUrl: "https://www.producthunt.com/posts/compliance-gw",
        publishedAt: "2026-12-24T00:00:00.000Z",
      },
      "id"
    );
    await d1.executor.batch(stmtsA);

    // Searching by product domain finds the signal even though "MagicSpeak" wasn't in the title!
    const hitRes = await searchSignalsCorpus(
      { query: "https://magicspeak.app/", locale: "en", limit: 10 },
      { d1: d1.executor }
    );
    assert.equal(hitRes.items.length, 1);
    assert.equal(hitRes.items[0]?.id, "sig-aaa111222333");

    // Searching an unindexed .com domain returns 0 honest hits despite "company"/"community"/"commercial" in corpus
    const missRes = await searchSignalsCorpus(
      { query: "pwfauth.com/", locale: "en", limit: 10 },
      { d1: d1.executor }
    );
    assert.equal(missRes.items.length, 0);
  });

  it("2. enforces 4-locale search-empty submit CTA copy, Community/Featured sublabels, and PII-safe query_preview", () => {
    for (const loc of LOCALES) {
      const copy = buildBoardIslandCopy(loc);
      assert.ok(copy.emptySearchTitleTpl.includes("{0}"));
      assert.ok(copy.emptySearchSubmitDesc.length > 15);
      assert.ok(copy.emptySearchSubmitCta.length > 5);
      assert.ok(copy.searchAllScopesCta.length > 5);

      const comm = localizeSourceSublabel("Community Launch", loc);
      const feat = localizeSourceSublabel("Featured Launch", loc);
      assert.ok(comm.length > 0 && feat.length > 0);

      if (loc === "en") {
        assert.ok(!HAS_CJK_RE.test(copy.emptySearchTitleTpl));
        assert.ok(!HAS_CJK_RE.test(copy.emptySearchSubmitDesc));
        assert.ok(!HAS_CJK_RE.test(copy.emptySearchSubmitCta));
        assert.ok(!HAS_CJK_RE.test(copy.searchAllScopesCta));
        assert.ok(!HAS_CJK_RE.test(comm));
        assert.ok(!HAS_CJK_RE.test(feat));
      }
    }

    assert.equal(
      sanitizeSearchQueryPreview("  founder@startup.io  MagicSpeak?token=secret123 "),
      "[email] MagicSpeak"
    );
    assert.equal(
      sanitizeSearchQueryPreview("abcdefghijklmnopqrstuvwxyz0123456789").length,
      32
    );
  });

  it("3. classifies submission authenticity accurately and runs full approve -> D1/FTS5 upsert -> Resend email loop", async () => {
    const sampleRows: ProductSubmissionRecord[] = [
      {
        id: "subp_verified",
        product_name: "PlumbDraft",
        product_url: "https://www.plumbdraft.com/",
        tagline: "Browser-native 2D/3D architectural CAD studio for builders.",
        metrics_proof: "",
        badge_url: "",
        contact_email: "simone@plumbdraft.com",
        tier: "free",
        locale: "en",
        status: "pending",
        submitter_ip_hash: "ip_plumb",
        created_at: "2026-12-23T08:48:33.000Z",
      },
      {
        id: "subp_indie",
        product_name: "Unforbid",
        product_url: "https://unforbid.com/",
        tagline: "Uncensored developer inference API gateway for open models.",
        metrics_proof: "",
        badge_url: "",
        contact_email: "founder.unforbid@gmail.com",
        tier: "free",
        locale: "zh",
        status: "pending",
        submitter_ip_hash: "ip_unforbid",
        created_at: "2026-12-22T05:22:37.000Z",
      },
      {
        id: "subp_sandbox",
        product_name: "字幕尺",
        product_url: "https://sceneline-srt.foggykayak512.chatgpt.site/",
        tagline: "给反复调整字幕的剪辑师平移 UTF-8 SRT 时间轴。",
        metrics_proof: "",
        badge_url: "",
        contact_email: "editor@gmail.com",
        tier: "free",
        locale: "zh",
        status: "pending",
        submitter_ip_hash: "ip_srt",
        created_at: "2026-12-22T06:09:20.000Z",
      },
      {
        id: "subp_agency_1",
        product_name: "DeedArc",
        product_url: "https://deedarc.com/",
        tagline: "UK property bridging loan calculator for brokers.",
        metrics_proof: "",
        badge_url: "",
        contact_email: "deedarc@gmail.com",
        tier: "free",
        locale: "en",
        status: "pending",
        submitter_ip_hash: "ip_shared_vienna",
        created_at: "2026-12-15T07:29:26.000Z",
      },
      {
        id: "subp_agency_2",
        product_name: "Marquorum",
        product_url: "https://marquorum.com/",
        tagline: "Affiliate network for independent newsletter creators.",
        metrics_proof: "",
        badge_url: "",
        contact_email: "josef@akii.com",
        tier: "free",
        locale: "en",
        status: "pending",
        submitter_ip_hash: "ip_shared_vienna",
        created_at: "2026-12-15T06:55:24.000Z",
      },
    ];

    const ipMap = buildIpRootDomainCounts(sampleRows);
    assert.equal(
      classifySubmissionAuthenticity(sampleRows[0]!, ipMap).kind,
      "verified_founder"
    );
    assert.equal(
      classifySubmissionAuthenticity(sampleRows[1]!, ipMap).kind,
      "indie_founder"
    );
    assert.equal(
      classifySubmissionAuthenticity(sampleRows[2]!, ipMap).kind,
      "sandbox_demo"
    );
    assert.equal(
      classifySubmissionAuthenticity(sampleRows[3]!, ipMap).kind,
      "directory_agency"
    );

    const d1 = createTestD1();
    const s = sampleRows[0]!;
    await d1.executor.run(
      `INSERT INTO product_submissions (
         id, product_name, product_url, tagline, metrics_proof, badge_url,
         contact_email, tier, locale, status, submitter_ip_hash, created_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`,
      [
        s.id,
        s.product_name,
        s.product_url,
        s.tagline,
        s.metrics_proof,
        s.badge_url ?? "",
        s.contact_email,
        s.tier,
        s.locale,
        s.status,
        s.submitter_ip_hash,
        s.created_at,
      ]
    );

    const capturedEmails: Array<Record<string, unknown>> = [];
    const mock = installFetchMock((url, init) => {
      assert.equal(url, "https://api.resend.com/emails");
      capturedEmails.push(
        JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>
      );
      return jsonResponse({ id: "re_msg_approved_1" }, 200);
    });

    try {
      const outcome = await approveAndPublishSubmission({
        d1: d1.executor,
        submissionId: "subp_verified",
        mode: "approved",
        useLlm: false,
        sendEmail: true,
        dateKey: "2026-12-25",
        env: {
          RESEND_API_KEY: "re_test_valid_key_123",
          NEXT_PUBLIC_SITE_URL: "https://radar.aibuildon.com",
        },
      });

      assert.equal(outcome.submission.status, "approved");
      assert.equal(outcome.emailSent, true);
      assert.ok(outcome.seoSlug.includes(outcome.signalId));

      // Verify EN approval email has zero CJK leaks and contains live detail URL + badge snippet
      const capturedEmailBody = capturedEmails[0];
      assert.ok(capturedEmailBody);
      assert.ok(!HAS_CJK_RE.test(String(capturedEmailBody.subject ?? "")));
      assert.ok(!HAS_CJK_RE.test(String(capturedEmailBody.text ?? "")));
      assert.ok(
        String(capturedEmailBody.html ?? "").includes("/badges/featured-dark.svg")
      );
      assert.ok(
        String(capturedEmailBody.html ?? "").includes(
          `/en/signal/${outcome.seoSlug}`
        )
      );

      // Verify 1:1 rowid FTS5 integrity & immediate domain searchability
      const align = await d1.executor.first<{
        missing: number;
        orphan: number;
      }>(
        `SELECT
           (SELECT COUNT(*) FROM signal_items si LEFT JOIN signal_fts f ON f.rowid = si.rowid WHERE f.rowid IS NULL) AS missing,
           (SELECT COUNT(*) FROM signal_fts f LEFT JOIN signal_items si ON si.rowid = f.rowid WHERE si.rowid IS NULL) AS orphan`
      );
      assert.equal(align?.missing, 0);
      assert.equal(align?.orphan, 0);

      const searchHit = await searchSignalsCorpus(
        { query: "plumbdraft.com", locale: "en", limit: 5 },
        { d1: d1.executor }
      );
      assert.equal(searchHit.items.length, 1);
      assert.equal(searchHit.items[0]?.id, outcome.signalId);
    } finally {
      mock.restore();
    }
  });

  it("4. rescues pending newsletter subscribers with confirm_sent_at IS NULL once RESEND_API_KEY is available", async () => {
    const d1 = createTestD1();
    await d1.executor.run(
      `INSERT INTO newsletter_subscribers (
         id, email, locale, cadence, status, unsubscribe_token, confirm_token,
         confirm_sent_at, confirmed_at, created_at, updated_at
       ) VALUES (
         'sub_rescue_1', 'reader@icloud.com', 'ja', 'weekly', 'pending',
         'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
         'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
         NULL, NULL, '2026-12-22T01:16:37.137Z', '2026-12-22T01:16:37.137Z'
       )`
    );

    const dry = await rescuePendingNewsletterConfirmations({
      d1: d1.executor,
      dryRun: true,
    });
    assert.equal(dry.scanned, 1);
    assert.equal(dry.sent, 0);

    let sentCount = 0;
    const mock = installFetchMock((url) => {
      assert.equal(url, "https://api.resend.com/emails");
      sentCount += 1;
      return jsonResponse({ id: "re_confirm_rescued" }, 200);
    });

    try {
      const live = await rescuePendingNewsletterConfirmations({
        d1: d1.executor,
        env: {
          RESEND_API_KEY: "re_test_rescue_key_456",
          NEXT_PUBLIC_SITE_URL: "https://radar.aibuildon.com",
        },
      });
      assert.equal(live.scanned, 1);
      assert.equal(live.sent, 1);
      assert.equal(sentCount, 1);

      const updated = await d1.executor.first<{ confirm_sent_at: string | null }>(
        `SELECT confirm_sent_at FROM newsletter_subscribers WHERE id = 'sub_rescue_1'`
      );
      assert.ok(updated?.confirm_sent_at);
    } finally {
      mock.restore();
    }
  });
});
