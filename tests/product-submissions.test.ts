import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { SubmitProductForm } from "../src/components/islands/SubmitProductForm";
import {
  isLocalhostTurnstileRuntime,
  resolveTurnstileSubmitDecision,
  shouldAllowTokenlessFallbackPost,
} from "../src/components/islands/TurnstileField";
import { createInMemoryD1Executor } from "../src/db/d1-cli";
import { LOCALES } from "../src/i18n/config";
import { getDictionary } from "../src/i18n/dictionaries";
import { getSubmitDocCopy } from "../src/i18n/static-docs";
import { buildStaticDocJsonLd, buildStaticDocMetadata } from "../src/lib/seo";
import {
  buildSitemapShardEntriesFromData,
  type SitemapEntry,
} from "../src/lib/sitemaps";
import {
  MAX_SUBMISSIONS_PER_WINDOW,
  resetSubmissionRateLimitForTests,
  resolveSponsorCheckoutUrl,
  sanitizeSubmissionUrl,
} from "../src/lib/submissions";
import { createRadarWorkerGateway } from "../src/worker/gateway";
import type { WorkerEnv } from "../src/worker/types";
import {
  installFetchMock,
  jsonResponse,
  resetOfflineTestGuard,
} from "./helpers/env-guard";

const CJK_RE = /[\u4e00-\u9fff\u3040-\u30ff]/;

function createMockD1Binding(
  executor: ReturnType<typeof createInMemoryD1Executor>["executor"]
) {
  const wrapPrepared = (sql: string, params: unknown[] = []) => ({
    bind(...nextParams: unknown[]) {
      return wrapPrepared(sql, nextParams);
    },
    async all() {
      return executor.query(sql, params as never);
    },
    async first() {
      return executor.first(sql, params as never);
    },
    async run() {
      return executor.run(sql, params as never);
    },
    _sql: sql,
    _params: params,
  });

  return {
    prepare(sql: string) {
      return wrapPrepared(sql);
    },
    async batch(stmts: Array<{ _sql: string; _params: unknown[] }>) {
      return executor.batch(
        stmts.map((s) => ({ sql: s._sql, params: s._params as never }))
      );
    },
  };
}

describe("Task 4 (P2): Founder Product Submissions (/[locale]/submit & POST /api/submissions)", () => {
  it("1. renders symmetric 4-locale submit copy, SSR form, SEO metadata, JSON-LD, sitemap & ZERO CJK leaks in EN", () => {
    for (const loc of LOCALES) {
      const copy = getSubmitDocCopy(loc);
      const dict = getDictionary(loc);
      assert.ok(copy.seoTitle.length > 10);
      assert.ok(copy.h1.length > 10);
      assert.ok(copy.featured.perks.length >= 3);
      assert.ok(dict.footer.submitLabel.length >= 2);

      const seo = buildStaticDocMetadata({
        locale: loc,
        page: "submit",
        title: copy.seoTitle,
        description: copy.description,
        breadcrumbLabel: copy.breadcrumbLabel,
      });
      const jsonLd = buildStaticDocJsonLd({
        locale: loc,
        page: "submit",
        title: copy.seoTitle,
        description: copy.description,
        breadcrumbLabel: copy.breadcrumbLabel,
      });
      const ssrHtml = renderToString(
        h(SubmitProductForm, {
          locale: loc,
          copy: copy.form,
          turnstileSiteKey: "0x4AAAAAAGbYBCXwwwyyjXoo",
        })
      );
      assert.ok(ssrHtml.includes('name="productName"'));
      assert.ok(ssrHtml.includes('name="productUrl"'));
      assert.ok(ssrHtml.includes('name="tagline"'));
      assert.ok(ssrHtml.includes('name="metricsProof"'));
      assert.ok(ssrHtml.includes('name="contactEmail"'));
      assert.ok(ssrHtml.includes('name="website"'), "includes hidden honeypot");
      assert.ok(
        ssrHtml.includes('data-turnstile-appearance="always"'),
        "SubmitProductForm must render Turnstile with appearance=always so laptop/VPN users immediately see verification state"
      );
      assert.equal(
        ssrHtml.includes("empty:hidden"),
        false,
        "Turnstile mount container must never use display:none (empty:hidden) before size=flexible renders"
      );

      if (loc === "en") {
        const enSerialized = JSON.stringify({
          copy,
          footerSubmit: dict.footer.submitLabel,
          seo,
          jsonLd,
          ssrHtml,
        });
        assert.equal(
          CJK_RE.test(enSerialized),
          false,
          "English submit page/copy/metadata/SSR must have ZERO CJK characters"
        );
      }
    }

    // Sitemap core shard includes all 4 localized /submit entries with symmetric hreflang
    const coreEntries = buildSitemapShardEntriesFromData({
      rawShard: "core",
      siteUrl: "https://radar.aibuildon.com",
      dates: ["2026-12-14"],
      hubIndex: { topics: [], sources: [] },
      indexableSignals: [],
    });
    if (!coreEntries) {
      throw new Error("core.xml sitemap entries must be non-null");
    }
    for (const loc of LOCALES) {
      const submitEntry: SitemapEntry | undefined = coreEntries.find(
        (item: SitemapEntry) =>
          item.url === `https://radar.aibuildon.com/${loc}/submit`
      );
      if (!submitEntry) {
        throw new Error(`core.xml must include /${loc}/submit`);
      }
      assert.equal(
        submitEntry.alternates?.languages?.["x-default"],
        "https://radar.aibuildon.com/en/submit"
      );
    }

    // Sponsor checkout URL resolver enforces https:// only
    assert.equal(
      resolveSponsorCheckoutUrl({
        NEXT_PUBLIC_SPONSOR_CHECKOUT_URL: "https://creem.io/checkout/afr-featured",
      }),
      "https://creem.io/checkout/afr-featured"
    );
    assert.equal(
      resolveSponsorCheckoutUrl({
        NEXT_PUBLIC_SPONSOR_CHECKOUT_URL: "javascript:alert(1)",
      }),
      undefined
    );
    assert.equal(
      resolveSponsorCheckoutUrl({
        NEXT_PUBLIC_SPONSOR_CHECKOUT_URL: "http://insecure.example.com/pay",
      }),
      undefined
    );
  });

  it("2. gateway redirects unprefixed /submit with 307 locale negotiation and passes through /[locale]/submit", async () => {
    const fallbackHits: string[] = [];
    const gateway = createRadarWorkerGateway({
      fallbackFetch: (req) => {
        fallbackHits.push(new URL(req.url).pathname);
        return new Response("submit-page-ok", { status: 200 });
      },
    });

    const redirectJa = await gateway.fetch(
      new Request("https://radar.aibuildon.com/submit", {
        headers: { "Accept-Language": "ja,en;q=0.8" },
      })
    );
    assert.equal(redirectJa.status, 307);
    assert.equal(
      redirectJa.headers.get("location"),
      "https://radar.aibuildon.com/ja/submit"
    );

    const directEn = await gateway.fetch(
      new Request("https://radar.aibuildon.com/en/submit")
    );
    assert.equal(directEn.status, 200);
    assert.ok(fallbackHits.includes("/en/submit"));

    const invalidNested = await gateway.fetch(
      new Request("https://radar.aibuildon.com/en/submit/extra")
    );
    assert.equal(invalidNested.status, 404);
  });

  it("3. POST /api/submissions validates URLs, traps honeypot, enforces Turnstile & IP sliding-window rate limits, and silently degrades webhook failure", async () => {
    resetOfflineTestGuard();
    resetSubmissionRateLimitForTests();
    const { executor, db } = createInMemoryD1Executor();

    try {
      const mockDb = createMockD1Binding(executor);
      const gateway = createRadarWorkerGateway({
        fallbackFetch: () => new Response("fallback", { status: 404 }),
      });

      const baseEnv: WorkerEnv = {
        DB: mockDb as unknown as WorkerEnv["DB"],
        TURNSTILE_SECRET_KEY: "ts_test_secret",
        TURNSTILE_EXPECTED_HOSTNAMES: "radar.aibuildon.com",
        OPS_ALERT_WEBHOOK_URL: "https://hooks.slack.com/services/T000/B000/XXXX",
      };

      const postSubmission = (
        body: Record<string, unknown>,
        ip = "203.0.113.42",
        env: WorkerEnv = baseEnv
      ) =>
        gateway.fetch(
          new Request("https://radar.aibuildon.com/api/submissions", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "CF-Connecting-IP": ip,
            },
            body: JSON.stringify(body),
          }),
          env
        );

      // 3a. Illegal URL schemes & localhost/private IPs rejected
      for (const badUrl of [
        "javascript:alert(1)",
        "data:text/html,<script>alert(1)</script>",
        "ftp://example.com/file",
        "http://localhost:3000",
        "https://127.0.0.1/admin",
        "https://192.168.1.10/app",
      ]) {
        assert.equal(
          sanitizeSubmissionUrl(badUrl),
          null,
          `sanitizeSubmissionUrl must reject ${badUrl}`
        );
      }

      const badUrlRes = await postSubmission({
        productName: "BadTool",
        productUrl: "javascript:alert(1)",
        tagline: "Automated workflow assistant for indie founders",
        contactEmail: "founder@example.com",
        locale: "en",
      });
      assert.equal(badUrlRes.status, 400);
      assert.equal(
        ((await badUrlRes.json()) as { code: string }).code,
        "INVALID_PRODUCT_URL"
      );

      // 3b. Honeypot silently succeeds with 0 DB writes & 0 external fetch calls
      const honeyRes = await postSubmission({
        productName: "BotSpam",
        productUrl: "https://botspam.example.com",
        tagline: "Automated spam submission from headless bot",
        contactEmail: "bot@example.com",
        website: "https://bot-filled-honeypot.invalid",
      });
      assert.equal(honeyRes.status, 200);
      const countAfterHoney = db
        .prepare("SELECT COUNT(*) AS cnt FROM product_submissions")
        .get() as { cnt: number };
      assert.equal(countAfterHoney.cnt, 0);

      // 3c. Missing Turnstile token rejected with 403 TURNSTILE_REQUIRED
      const noTokenRes = await postSubmission({
        productName: "SnapInvoice",
        productUrl: "https://snapinvoice.io",
        tagline: "Automated invoicing and Stripe reminders for solo freelancers",
        contactEmail: "founder@snapinvoice.io",
        locale: "en",
      });
      assert.equal(noTokenRes.status, 403);
      assert.equal(
        ((await noTokenRes.json()) as { code: string }).code,
        "TURNSTILE_REQUIRED"
      );

      // 3d. Valid Turnstile token persists row + fires webhook; webhook 500 degrades silently!
      let webhookAttempts = 0;
      let webhookReturnStatus = 500;
      const fetchMock = installFetchMock((url) => {
        if (url.includes("challenges.cloudflare.com/turnstile/v0/siteverify")) {
          return jsonResponse({
            success: true,
            action: "product_submit",
            hostname: "radar.aibuildon.com",
          });
        }
        if (url.includes("hooks.slack.com")) {
          webhookAttempts += 1;
          return new Response("webhook error", { status: webhookReturnStatus });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      });

      try {
        const okRes = await postSubmission({
          productName: "SnapInvoice",
          productUrl: "https://snapinvoice.io",
          tagline: "Automated invoicing and Stripe reminders for solo freelancers",
          metricsProof: "$4.8k MRR verified on Stripe",
          contactEmail: "Founder@SnapInvoice.io",
          locale: "en",
          turnstileToken: "valid-turnstile-token-1",
        });
        assert.equal(okRes.status, 200);
        const okJson = (await okRes.json()) as {
          ok: boolean;
          status: string;
          id: string;
        };
        assert.equal(okJson.ok, true);
        assert.equal(okJson.status, "submitted");
        assert.ok(okJson.id.startsWith("subp_"));
        assert.equal(webhookAttempts, 1, "ops webhook attempted");

        // Verify persisted row has hashed IP (never plaintext) and UTC ISO-8601 timestamp
        const savedRow = db
          .prepare("SELECT * FROM product_submissions WHERE id = ?")
          .get(okJson.id) as {
          product_name: string;
          contact_email: string;
          submitter_ip_hash: string;
          created_at: string;
          status: string;
        };
        assert.equal(savedRow.product_name, "SnapInvoice");
        assert.equal(savedRow.contact_email, "founder@snapinvoice.io");
        assert.equal(savedRow.status, "pending");
        assert.notEqual(savedRow.submitter_ip_hash, "203.0.113.42");
        assert.match(savedRow.submitter_ip_hash, /^[a-f0-9]{32,64}$/);
        assert.match(
          savedRow.created_at,
          /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
        );

        // Verify EXPLAIN QUERY PLAN uses product_submissions_ip_created_idx
        const plan = db
          .prepare(
            `EXPLAIN QUERY PLAN
             SELECT 1 FROM product_submissions
             WHERE submitter_ip_hash = ?1 AND created_at >= ?2
             LIMIT 5`
          )
          .all(savedRow.submitter_ip_hash, "2026-01-01T00:00:00.000Z") as Array<{
          detail?: string;
        }>;
        assert.ok(
          plan.some((p) =>
            String(p.detail ?? "").includes("product_submissions_ip_created_idx")
          ),
          "sliding-window IP rate limit must hit product_submissions_ip_created_idx"
        );

        // 3e. Memory + D1 sliding-window IP rate limit returns 429 after MAX_SUBMISSIONS_PER_WINDOW
        webhookReturnStatus = 200;
        const rateIp = "198.51.100.77";
        for (let i = 0; i < MAX_SUBMISSIONS_PER_WINDOW; i += 1) {
          const r = await postSubmission(
            {
              productName: `Tool ${i + 1}`,
              productUrl: `https://tool-${i + 1}.example.com`,
              tagline: "High-margin workflow automation micro-SaaS for agencies",
              contactEmail: `founder${i}@example.com`,
              locale: "zh",
              turnstileToken: `tok-${i}`,
            },
            rateIp
          );
          assert.equal(r.status, 200, `attempt ${i + 1} should pass`);
        }

        const memLimited = await postSubmission(
          {
            productName: "Tool Overflow",
            productUrl: "https://overflow.example.com",
            tagline: "High-margin workflow automation micro-SaaS for agencies",
            contactEmail: "overflow@example.com",
            locale: "zh",
            turnstileToken: "tok-overflow",
          },
          rateIp
        );
        assert.equal(memLimited.status, 429);

        // Even after resetting in-memory limiter (simulating cold Worker isolate), D1 sliding window still enforces 429!
        resetSubmissionRateLimitForTests();
        const d1Limited = await postSubmission(
          {
            productName: "Tool Cold Isolate Overflow",
            productUrl: "https://cold.example.com",
            tagline: "High-margin workflow automation micro-SaaS for agencies",
            contactEmail: "cold@example.com",
            locale: "zh",
            turnstileToken: "tok-cold",
          },
          rateIp
        );
        assert.equal(d1Limited.status, 429);
      } finally {
        fetchMock.restore();
      }
    } finally {
      db.close();
    }
  });

  it("4. Turnstile submit pre-flight blocks doomed tokenless 403 POSTs in production, prompts immediately on interactive challenges, recovers from error/timeout, and preserves localhost dev bypass", () => {
    // Ready token -> submit immediately
    assert.equal(
      resolveTurnstileSubmitDecision({
        hasSiteKey: true,
        token: "valid-token",
        status: "verified",
        allowLocalhostBypass: false,
      }),
      "submit_now"
    );

    // No sitekey configured -> submit immediately
    assert.equal(
      resolveTurnstileSubmitDecision({
        hasSiteKey: false,
        token: "",
        status: "idle",
        allowLocalhostBypass: false,
      }),
      "submit_now"
    );

    // Localhost dev bypass -> submit immediately even without token
    assert.equal(isLocalhostTurnstileRuntime("localhost"), true);
    assert.equal(isLocalhostTurnstileRuntime("127.0.0.1"), true);
    assert.equal(isLocalhostTurnstileRuntime("radar.aibuildon.com"), false);
    assert.equal(
      resolveTurnstileSubmitDecision({
        hasSiteKey: true,
        token: "",
        status: "error",
        allowLocalhostBypass: true,
      }),
      "submit_now"
    );
    assert.equal(
      shouldAllowTokenlessFallbackPost({
        hasSiteKey: true,
        allowLocalhostBypass: true,
      }),
      true
    );

    // Production interactive checkbox -> prompt immediately (ZERO 12s hang, ZERO doomed 403 POST)
    assert.equal(
      resolveTurnstileSubmitDecision({
        hasSiteKey: true,
        token: "",
        status: "interactive",
        allowLocalhostBypass: false,
      }),
      "prompt_interactive"
    );

    // Production error or timeout -> reset & retry instead of deadlocking or shooting tokenless 403
    assert.equal(
      resolveTurnstileSubmitDecision({
        hasSiteKey: true,
        token: "",
        status: "error",
        allowLocalhostBypass: false,
      }),
      "reset_and_retry"
    );
    assert.equal(
      resolveTurnstileSubmitDecision({
        hasSiteKey: true,
        token: "",
        status: "timeout",
        allowLocalhostBypass: false,
      }),
      "reset_and_retry"
    );

    // Production verifying/expired -> wait for silent token, and never allow tokenless fallback POST
    assert.equal(
      resolveTurnstileSubmitDecision({
        hasSiteKey: true,
        token: "",
        status: "verifying",
        allowLocalhostBypass: false,
      }),
      "wait_for_token"
    );
    assert.equal(
      resolveTurnstileSubmitDecision({
        hasSiteKey: true,
        token: "",
        status: "expired",
        allowLocalhostBypass: false,
      }),
      "wait_for_token"
    );
    assert.equal(
      shouldAllowTokenlessFallbackPost({
        hasSiteKey: true,
        allowLocalhostBypass: false,
      }),
      false
    );
  });
});
