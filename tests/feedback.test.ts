import "./helpers/env-guard";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { FeedbackModal } from "../src/components/islands/FeedbackModal";
import { setD1ForTests } from "../src/db/d1";
import { LOCALES } from "../src/i18n/config";
import { getDictionary } from "../src/i18n/dictionaries";
import { buildFeedbackIslandCopy } from "../src/i18n/island-copy";
import {
  FEEDBACK_MAX_CONTACT_LENGTH,
  FEEDBACK_MAX_LENGTH,
  resetFeedbackRateLimitForTests,
  sanitizeFeedbackContact,
  sanitizeFeedbackMessage,
  sanitizeFeedbackPagePath,
} from "../src/lib/feedback";
import { resetOfflineTestGuard } from "./helpers/env-guard";
import { createTestD1, createTestWorkerHarness } from "./helpers/mock-db";

const CJK_RE = /[\u4e00-\u9fff\u3040-\u30ff]/;

describe("User Feedback Validation, D1 Hono API Route, Rate Limit & 4-Locale Preact Island", () => {
  beforeEach(() => {
    resetOfflineTestGuard();
    resetFeedbackRateLimitForTests();
    setD1ForTests(null);
  });

  afterEach(() => {
    setD1ForTests(null);
    resetFeedbackRateLimitForTests();
    resetOfflineTestGuard();
  });

  it("sanitizes feedback messages, optional contact strings, and page paths safely", () => {
    assert.equal(sanitizeFeedbackMessage("   "), null);
    assert.equal(sanitizeFeedbackMessage("abc"), null);
    assert.equal(
      sanitizeFeedbackMessage("  Great radar!\r\nAdd IndiePage\0  "),
      "Great radar!\nAdd IndiePage"
    );
    assert.equal(
      sanitizeFeedbackMessage("x".repeat(FEEDBACK_MAX_LENGTH + 1)),
      null
    );

    assert.deepEqual(sanitizeFeedbackContact(undefined), {
      ok: true,
      value: null,
    });
    assert.deepEqual(sanitizeFeedbackContact("   "), {
      ok: true,
      value: null,
    });
    assert.deepEqual(sanitizeFeedbackContact("  founder@indie.io\r\n "), {
      ok: true,
      value: "founder@indie.io",
    });
    assert.deepEqual(
      sanitizeFeedbackContact("x".repeat(FEEDBACK_MAX_CONTACT_LENGTH + 1)),
      { ok: false }
    );
    assert.deepEqual(sanitizeFeedbackContact(12345), { ok: false });

    assert.equal(
      sanitizeFeedbackPagePath(
        "https://radar.aibuildon.com/zh/daily/2026-11-24?tab=revenue"
      ),
      "/zh/daily/2026-11-24?tab=revenue"
    );
    assert.equal(sanitizeFeedbackPagePath("//evil.example.com/phish"), "/");
    assert.equal(sanitizeFeedbackPagePath("javascript:alert(1)"), "/");
    assert.equal(
      sanitizeFeedbackPagePath("/en/topic/ai-agents"),
      "/en/topic/ai-agents"
    );
  });

  it("validates malformed JSON, type, message, contact, honeypot trap, missing D1, and D1 error redaction", async () => {
    const worker = createTestWorkerHarness();

    const badJson = await worker.fetch("/api/feedback", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": "203.0.113.10",
      },
      body: "{broken",
    });
    assert.equal(badJson.status, 400);
    assert.deepEqual(await badJson.json(), {
      ok: false,
      code: "INVALID_JSON",
    });

    const badType = await worker.fetch("/api/feedback", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": "203.0.113.11",
      },
      body: JSON.stringify({
        type: "invalid_kind",
        message: "Please add OpenAlternative source",
      }),
    });
    assert.equal(badType.status, 400);
    assert.deepEqual(await badType.json(), {
      ok: false,
      code: "INVALID_TYPE",
    });

    const shortMsg = await worker.fetch("/api/feedback", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": "203.0.113.12",
      },
      body: JSON.stringify({ type: "bug", message: "hi" }),
    });
    assert.equal(shortMsg.status, 400);
    assert.deepEqual(await shortMsg.json(), {
      ok: false,
      code: "INVALID_MESSAGE",
    });

    // Honeypot silently returns 200 submitted with 0 D1 writes
    const testD1 = createTestD1();
    setD1ForTests(testD1.executor);
    const hpRes = await worker.fetch("/api/feedback", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": "203.0.113.13",
      },
      body: JSON.stringify({
        type: "suggestion",
        message: "Buy cheap backlinks now!",
        website: "https://spam-bot.biz",
      }),
    });
    assert.equal(hpRes.status, 200);
    assert.deepEqual(await hpRes.json(), {
      ok: true,
      status: "submitted",
    });
    assert.equal(testD1.listFeedback().length, 0);

    // Missing D1 returns 503 DB_NOT_CONFIGURED
    setD1ForTests(null);
    const noDbRes = await worker.fetch("/api/feedback", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": "203.0.113.14",
      },
      body: JSON.stringify({
        type: "suggestion",
        message: "Add Stripe verified filter!",
        locale: "zh",
      }),
    });
    assert.equal(noDbRes.status, 503);
    assert.deepEqual(await noDbRes.json(), {
      ok: false,
      code: "DB_NOT_CONFIGURED",
    });

    // D1 failure returns 500 without leaking connection credentials
    const throwingD1 = createTestD1({ throwOnQuery: true });
    setD1ForTests(throwingD1.executor);
    const errRes = await worker.fetch("/api/feedback", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": "203.0.113.15",
      },
      body: JSON.stringify({
        type: "bug",
        message: "Mobile header overlaps on 320px screen",
      }),
    });
    assert.equal(errRes.status, 500);
    const errText = await errRes.text();
    assert.equal(errText.includes("secret_token_xyz"), false);
    assert.deepEqual(JSON.parse(errText), { ok: false, code: "SERVER_ERROR" });
  });

  it("persists valid feedback to D1 user_feedback table and enforces cross-isolate IP rate limiting without storing raw IP", async () => {
    const testD1 = createTestD1();
    setD1ForTests(testD1.executor);
    const worker = createTestWorkerHarness();

    const clientIp = "198.51.100.99";
    for (let i = 0; i < 8; i++) {
      resetFeedbackRateLimitForTests();
      const res = await worker.fetch("/api/feedback", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "cf-connecting-ip": clientIp,
        },
        body: JSON.stringify({
          type: i === 0 ? "source" : "suggestion",
          message: `Please track MicroLaunch leaderboard #${i + 1}`,
          contact: i === 0 ? "@indie_builder" : "",
          pagePath: "/zh/daily/2026-11-24",
          locale: "zh",
        }),
      });
      assert.equal(res.status, 200);
      const data = (await res.json()) as {
        ok: boolean;
        status: string;
        id: string;
      };
      assert.equal(data.ok, true);
      assert.equal(data.status, "submitted");
      assert.ok(data.id.startsWith("fb_"));
    }

    const rows = testD1.listFeedback();
    assert.equal(rows.length, 8);
    const first = rows[0]!;
    assert.equal(first.type, "source");
    assert.equal(first.contact, "@indie_builder");
    assert.equal(first.pagePath, "/zh/daily/2026-11-24");
    assert.equal(first.locale, "zh");
    assert.equal(first.status, "open");
    assert.ok(
      first.submitterIpHash && /^[a-f0-9]{32}$/.test(first.submitterIpHash)
    );
    assert.equal(first.submitterIpHash.includes(clientIp), false);
    assert.ok(first.createdAt.endsWith("Z"));
    assert.equal(rows[1]?.contact, null);

    // 9th submission from same IP across cold-started Worker isolate is blocked by D1 ISO-8601 sliding window
    resetFeedbackRateLimitForTests();
    const ninth = await worker.fetch("/api/feedback", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": clientIp,
      },
      body: JSON.stringify({
        type: "other",
        message: "Flood attempt #9 should be rate limited",
      }),
    });
    assert.equal(ninth.status, 429);
    assert.deepEqual(await ninth.json(), {
      ok: false,
      code: "RATE_LIMITED",
    });
  });

  it("renders FeedbackModal Preact Island across all 4 locales with explicit turnstileSiteKey prop and zero CJK leaks in English", () => {
    for (const locale of LOCALES) {
      const dict = getDictionary(locale);
      const copy = buildFeedbackIslandCopy(locale);

      const closedHtml = renderToString(
        h(FeedbackModal, {
          locale,
          copy,
          turnstileSiteKey: "0x4AAAAAAGbYBCXwwwyyjXoo",
          initialOpen: false,
        })
      );
      assert.equal(closedHtml, "");

      const openHtml = renderToString(
        h(FeedbackModal, {
          locale,
          copy,
          turnstileSiteKey: "0x4AAAAAAGbYBCXwwwyyjXoo",
          initialOpen: true,
        })
      );
      const escapedTitle = dict.feedback.modalTitle.replace(/&/g, "&amp;");
      assert.ok(openHtml.includes('role="dialog"'));
      assert.ok(openHtml.includes(escapedTitle));
      assert.ok(openHtml.includes(dict.feedback.submitCta));

      if (locale === "en") {
        assert.equal(
          CJK_RE.test(openHtml),
          false,
          "English FeedbackModal must never leak CJK characters"
        );
      }
    }
  });
});
