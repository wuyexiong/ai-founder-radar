import { existsSync } from "node:fs";
import { resolve } from "node:path";
import {
  expect,
  test,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import { TOPIC_SLUGS } from "../src/lib/seo-taxonomy";

const LOCALES = ["en", "zh", "zh-TW", "ja"] as const;
const CJK_RE = /[\u4e00-\u9fff\u3040-\u30ff]/;

const OPTIONAL_THIRD_PARTY_HOSTS = [
  "static.cloudflareinsights.com",
  "cloudflareinsights.com",
  "us.i.posthog.com",
  "us-assets.i.posthog.com",
  "eu.i.posthog.com",
  "eu-assets.i.posthog.com",
  "challenges.cloudflare.com",
  "www.googletagmanager.com",
  "www.clarity.ms",
];

function isAllowedLocalOrigin(urlStr: string): boolean {
  try {
    const u = new URL(urlStr);
    return u.hostname === "127.0.0.1" || u.hostname === "localhost";
  } catch {
    return urlStr.startsWith("data:") || urlStr.startsWith("blob:") || urlStr === "about:blank";
  }
}

function isOptionalThirdParty(urlStr: string): boolean {
  try {
    const host = new URL(urlStr).hostname.toLowerCase();
    return OPTIONAL_THIRD_PARTY_HOSTS.some(
      (allowed) => host === allowed || host.endsWith(`.${allowed}`)
    );
  } catch {
    return false;
  }
}

interface PageRuntimeAudit {
  consoleErrors: string[];
  pageErrors: string[];
  hydrationWarnings: string[];
  unexpectedExternalRequests: string[];
  assertClean: () => void;
}

async function attachOfflineAndConsoleAudit(
  context: BrowserContext,
  page: Page
): Promise<PageRuntimeAudit> {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const hydrationWarnings: string[] = [];
  const unexpectedExternalRequests: string[] = [];

  await context.route("**/*", async (route) => {
    const url = route.request().url();
    if (isAllowedLocalOrigin(url)) {
      await route.continue();
      return;
    }
    if (isOptionalThirdParty(url)) {
      // Fulfill optional third-party analytics/captcha scripts offline (0 external traffic)
      await route.fulfill({
        status: 200,
        contentType: url.endsWith(".js")
          ? "application/javascript; charset=utf-8"
          : "application/json; charset=utf-8",
        body: url.endsWith(".js") ? "" : "{}",
      });
      return;
    }
    unexpectedExternalRequests.push(url);
    await route.abort("blockedbyclient");
  });

  page.on("pageerror", (err) => {
    pageErrors.push(err.message || String(err));
  });

  page.on("console", (msg) => {
    const text = msg.text();
    const type = msg.type();
    if (type === "error") {
      consoleErrors.push(text);
    }
    if (
      /hydrat|did not match|text content does not match|expected server html/i.test(
        text
      )
    ) {
      hydrationWarnings.push(`[${type}] ${text}`);
    }
  });

  return {
    consoleErrors,
    pageErrors,
    hydrationWarnings,
    unexpectedExternalRequests,
    assertClean() {
      expect(
        consoleErrors,
        `Unexpected console errors: ${consoleErrors.join(" | ")}`
      ).toEqual([]);
      expect(
        pageErrors,
        `Unexpected page errors: ${pageErrors.join(" | ")}`
      ).toEqual([]);
      expect(
        hydrationWarnings,
        `Hydration warnings detected: ${hydrationWarnings.join(" | ")}`
      ).toEqual([]);
      expect(
        unexpectedExternalRequests,
        `Unexpected outbound requests in offline E2E: ${unexpectedExternalRequests.join(" | ")}`
      ).toEqual([]);
    },
  };
}

async function waitForIslandsHydrated(page: Page): Promise<void> {
  // Wait for eager/idle Preact islands (HeaderControls, BoardFilterIsland, SubmitProductIsland, etc.)
  // to hydrate. Lazy `client:visible` / `client:media` islands intentionally keep `ssr` until triggered.
  await page.waitForFunction(() => {
    const eagerIslands = Array.from(
      document.querySelectorAll(
        'astro-island:not([client="visible"]):not([client="media"])'
      )
    );
    return (
      eagerIslands.length > 0 &&
      eagerIslands.every((el) => !el.hasAttribute("ssr"))
    );
  });
}

test.describe("AI Founder Radar — Offline Real-Browser E2E Smoke Gate", () => {
  test("1. renders /en, /zh, /zh-TW, /ja under UTC & Asia/Shanghai with 0 console/page/hydration errors and 0 EN CJK leak", async ({
    browser,
    baseURL,
  }) => {
    for (const timezoneId of ["UTC", "Asia/Shanghai"] as const) {
      const context = await browser.newContext({
        baseURL,
        timezoneId,
        viewport: { width: 1280, height: 800 },
      });
      const page = await context.newPage();
      const audit = await attachOfflineAndConsoleAudit(context, page);

      try {
        for (const loc of LOCALES) {
          const res = await page.goto(`/${loc}`, { waitUntil: "networkidle" });
          expect(res?.status(), `/${loc} status`).toBe(200);
          await waitForIslandsHydrated(page);

          const activeDate = await page
            .locator("[data-active-date]")
            .first()
            .getAttribute("data-active-date");
          expect(activeDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);

          const cardCount = await page.locator("article[id^='sig-']").count();
          expect(cardCount, `/${loc} renders signal cards`).toBeGreaterThan(0);

          if (loc === "en") {
            // Verify UI chrome, main content, and inline scripts have zero CJK leaks
            const chromeText = await page.evaluate(() => {
              const inlineScripts = Array.from(
                document.querySelectorAll("script:not([src])")
              )
                .map((s) => s.textContent ?? "")
                .join(" ");
              const parts = [
                document.title,
                document
                  .querySelector('meta[name="description"]')
                  ?.getAttribute("content") ?? "",
                document.querySelector("header")?.textContent ?? "",
                document.querySelector("main")?.textContent ?? "",
                document.querySelector("aside")?.textContent ?? "",
                document.querySelector("footer")?.textContent ?? "",
                inlineScripts,
              ];
              return parts.join(" ");
            });
            expect(
              CJK_RE.test(chromeText),
              `/en UI/main/inline-script leaked CJK under ${timezoneId}: ${chromeText.slice(0, 200)}`
            ).toBe(false);

            // Verify lazy `client:visible` islands (e.g. Sidebar NewsletterCard) hydrate cleanly once scrolled into view
            if (timezoneId === "UTC") {
              const visibleIslands = page.locator(
                'astro-island[client="visible"]'
              );
              expect(
                await visibleIslands.count(),
                "/en renders at least one lazy client:visible island"
              ).toBeGreaterThan(0);
              await visibleIslands.first().scrollIntoViewIfNeeded();
              await expect(visibleIslands.first()).not.toHaveAttribute("ssr");
            }
          }
        }

        audit.assertClean();
      } finally {
        await context.close();
      }
    }
  });

  test("2. verifies all visible header & filter-bar lucide-* SVG icons keep compact dimensions (no 24px default bloat)", async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({
      baseURL,
      viewport: { width: 1280, height: 800 },
    });
    const page = await context.newPage();
    const audit = await attachOfflineAndConsoleAudit(context, page);

    try {
      await page.goto("/en", { waitUntil: "networkidle" });
      await waitForIslandsHydrated(page);

      const iconMetrics = await page.evaluate(() => {
        const svgs = Array.from(
          document.querySelectorAll("header svg.lucide, main svg.lucide")
        );
        return svgs
          .map((svg) => {
            const rect = svg.getBoundingClientRect();
            return {
              cls: svg.getAttribute("class") || "",
              width: Math.round(rect.width * 10) / 10,
              height: Math.round(rect.height * 10) / 10,
              visible: rect.width > 0 && rect.height > 0,
            };
          })
          .filter((m) => m.visible);
      });

      expect(iconMetrics.length).toBeGreaterThanOrEqual(8);
      for (const icon of iconMetrics) {
        expect(
          icon.width,
          `lucide icon (${icon.cls}) width bloated beyond 20px: ${icon.width}px`
        ).toBeLessThanOrEqual(20);
        expect(
          icon.height,
          `lucide icon (${icon.cls}) height bloated beyond 20px: ${icon.height}px`
        ).toBeLessThanOrEqual(20);
        expect(
          icon.width,
          `lucide icon (${icon.cls}) collapsed below 10px: ${icon.width}px`
        ).toBeGreaterThanOrEqual(10);
      }

      audit.assertClean();
    } finally {
      await context.close();
    }
  });

  test("3. supports date dropdown archive switch, symmetric locale switch, 6 category tabs, source filter & #tag filter", async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({
      baseURL,
      viewport: { width: 1280, height: 800 },
    });
    const page = await context.newPage();
    const audit = await attachOfflineAndConsoleAudit(context, page);

    try {
      await page.goto("/en", { waitUntil: "networkidle" });
      await waitForIslandsHydrated(page);

      // 3a. Open date dropdown & switch to an archive date
      const dateTrigger = page.locator(
        'header button[aria-controls="daily-archive-popover"]'
      );
      await dateTrigger.click();
      const popover = page.locator("#daily-archive-popover");
      await expect(popover).toBeVisible();

      const archiveLinks = popover.locator('a[href*="/daily/"]');
      const archiveLinkCount = await archiveLinks.count();
      expect(archiveLinkCount).toBeGreaterThan(0);

      const targetArchiveHref = await archiveLinks.first().getAttribute("href");
      expect(targetArchiveHref).toMatch(/^\/en\/daily\/\d{4}-\d{2}-\d{2}$/);
      await archiveLinks.first().click();
      await page.waitForURL(`**${targetArchiveHref}`);
      await waitForIslandsHydrated(page);

      const expectedDate = targetArchiveHref!.split("/").pop()!;
      await expect(
        page.locator(`[data-active-date="${expectedDate}"]`).first()
      ).toBeVisible();

      // 3b. Symmetric locale switch from /en/daily/:date -> /zh/daily/:date
      const langTrigger = page.locator('header button[aria-haspopup="listbox"]');
      await langTrigger.click();
      const zhOption = page.locator('header a[role="option"]', {
        hasText: "简体中文",
      });
      await expect(zhOption).toBeVisible();
      await zhOption.click();
      await page.waitForURL(`**/zh/daily/${expectedDate}`);
      await waitForIslandsHydrated(page);
      expect(await page.locator("html").getAttribute("lang")).toBe("zh-CN");

      // 3c. Navigate back to /en home and test all 6 category tabs
      await page.goto("/en", { waitUntil: "networkidle" });
      await waitForIslandsHydrated(page);

      const tabBar = page.locator("main div.sticky").first();
      const tabButtons = tabBar.locator("button");
      expect(await tabButtons.count()).toBe(6);

      // Click each of the 6 tabs (All, Verified Revenue, New Launches, Buyer Pain, AI & OSS, Top Picks)
      for (const idx of [1, 2, 3, 4, 5, 0]) {
        await tabButtons.nth(idx).click();
      }
      // Switch to "All Signals" so all sources and #tags are available
      await tabButtons.nth(1).click();

      // 3d. Source platform filter capsule
      const sourceBar = page.locator('main button[title^="Filter by "]').first();
      if ((await sourceBar.count()) > 0) {
        await sourceBar.click();
        await expect(page).toHaveURL(/[?&]source=/);
        // Clicking again clears source filter
        await sourceBar.click();
        await expect(page).not.toHaveURL(/[?&]source=/);
      }

      // 3e. #Tag filter capsule
      const tagButton = page
        .locator("main button")
        .filter({ hasText: /^#/ })
        .first();
      expect(await tagButton.count()).toBeGreaterThan(0);
      await tagButton.click();
      await expect(page).toHaveURL(/[?&]tag=/);
      // Click again to clear tag filter
      await tagButton.click();
      await expect(page).not.toHaveURL(/[?&]tag=/);

      audit.assertClean();
    } finally {
      await context.close();
    }
  });

  test("4. verifies desktop search input linkage, clear button alignment & /api/signals/search JSON response", async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({
      baseURL,
      viewport: { width: 1280, height: 800 },
    });
    const page = await context.newPage();
    const audit = await attachOfflineAndConsoleAudit(context, page);

    try {
      await page.goto("/en", { waitUntil: "networkidle" });
      await waitForIslandsHydrated(page);

      const searchInput = page.locator('header input[type="text"]');
      await expect(searchInput).toBeVisible();

      // Type a common query and capture real /api/signals/search response
      const searchResponsePromise = page.waitForResponse(
        (res) =>
          res.url().includes("/api/signals/search") &&
          res.request().method() === "GET"
      );

      await searchInput.fill("AI");
      const searchRes = await searchResponsePromise;
      expect(searchRes.status()).toBe(200);
      const searchJson = (await searchRes.json()) as {
        ok: boolean;
        items: unknown[];
      };
      expect(searchJson.ok).toBe(true);
      expect(Array.isArray(searchJson.items)).toBe(true);

      // Verify clear (X) button appears inside the search input and stays vertically centered
      const searchContainer = searchInput.locator("..");
      const clearBtn = searchContainer.locator("button");
      await expect(clearBtn).toBeVisible();

      const inputBox = await searchInput.boundingBox();
      const clearBox = await clearBtn.boundingBox();
      expect(inputBox).not.toBeNull();
      expect(clearBox).not.toBeNull();

      const inputCenterY = inputBox!.y + inputBox!.height / 2;
      const clearCenterY = clearBox!.y + clearBox!.height / 2;
      expect(
        Math.abs(clearCenterY - inputCenterY),
        `Clear button misaligned vertically: inputCenterY=${inputCenterY}, clearCenterY=${clearCenterY}`
      ).toBeLessThanOrEqual(4);
      expect(clearBox!.x + clearBox!.width).toBeLessThanOrEqual(
        inputBox!.x + inputBox!.width + 1
      );

      // Clear icon itself stays compact (h-3.5 w-3.5 -> ~14px)
      const clearSvgBox = await clearBtn.locator("svg").boundingBox();
      expect(clearSvgBox).not.toBeNull();
      expect(clearSvgBox!.width).toBeLessThanOrEqual(18);
      expect(clearSvgBox!.height).toBeLessThanOrEqual(18);

      // Clicking clear resets input
      await clearBtn.click();
      await expect(searchInput).toHaveValue("");
      await expect(clearBtn).toHaveCount(0);

      audit.assertClean();
    } finally {
      await context.close();
    }
  });

  test("5. supports bookmark persistence, light/dark theme toggle, and signal detail navigation + return", async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({
      baseURL,
      viewport: { width: 1280, height: 800 },
    });
    const page = await context.newPage();
    const audit = await attachOfflineAndConsoleAudit(context, page);

    try {
      await page.goto("/en", { waitUntil: "networkidle" });
      await waitForIslandsHydrated(page);

      // 5a. Bookmark the first signal card & verify header Saved counter + persistence across reload
      const firstCard = page.locator("article[id^='sig-']").first();
      const firstCardId = await firstCard.getAttribute("id");
      expect(firstCardId).toMatch(/^sig-/);

      const bookmarkBtn = firstCard.locator(
        'button[aria-label*="Save"], button[aria-label*="Bookmark"], button[title*="Save"], button[title*="Bookmark"]'
      ).first();
      await bookmarkBtn.click();

      const savedHeaderBtn = page.locator("header button", { hasText: "Saved" });
      await expect(savedHeaderBtn).toContainText("1");

      // Reload & verify localStorage persistence
      await page.reload({ waitUntil: "networkidle" });
      await waitForIslandsHydrated(page);
      await expect(savedHeaderBtn).toContainText("1");

      // Open Saved tab and verify saved item renders
      await savedHeaderBtn.click();
      await expect(page.locator(`article#${firstCardId}`)).toBeVisible();
      // Exit Saved tab back to default
      await savedHeaderBtn.click();

      // 5b. Light / Dark theme toggle
      const themeBtn = page.locator(
        'header button[aria-label*="Color theme" i], header button[title*="Color theme" i]'
      );
      await expect(themeBtn).toBeVisible();
      const initialDark = await page.evaluate(() =>
        document.documentElement.classList.contains("dark")
      );
      // Cycle system -> light -> dark -> system and confirm class changes at least once
      let sawToggle = false;
      for (let i = 0; i < 3; i += 1) {
        await themeBtn.click();
        const nextDark = await page.evaluate(() =>
          document.documentElement.classList.contains("dark")
        );
        if (nextDark !== initialDark) {
          sawToggle = true;
          break;
        }
      }
      expect(sawToggle, "Theme button must toggle html.dark class").toBe(true);

      // 5c. Navigate into signal detail page & return cleanly
      const detailLink = page
        .locator(`article#${firstCardId} a[href*="/en/signal/"]`)
        .first();
      const detailHref = await detailLink.getAttribute("href");
      expect(detailHref).toContain("/en/signal/");
      await detailLink.click();
      await page.waitForURL("**/en/signal/**");
      await waitForIslandsHydrated(page);

      await expect(page.locator("h1").first()).toBeVisible();
      const backLink = page.locator('header a[data-header-center-back="true"]');
      await expect(backLink).toBeVisible();
      await backLink.click();
      await page.waitForURL((u) => u.pathname === "/en" || u.pathname.startsWith("/en/daily/"));
      await waitForIslandsHydrated(page);

      // 5d. Verify Header primary nav links (Weekly MRR, Topics, Submit) & Sidebar Newsletter weekly/daily cadence toggle
      const headerNav = page.locator('header nav[data-header-primary-nav="true"]');
      await expect(headerNav.locator('a[href="/en/reports/weekly-revenue"]')).toBeVisible();
      await expect(headerNav.locator('a[href="/en#hub-directory"]')).toBeVisible();
      await expect(headerNav.locator('a[href="/en/submit"]')).toBeVisible();

      const sidebarNewsletter = page.locator('aside [data-newsletter-card="sidebar"]');
      await expect(sidebarNewsletter).toBeVisible();
      await expect(sidebarNewsletter).toHaveAttribute("data-newsletter-cadence", "weekly");
      await sidebarNewsletter.locator('[data-cadence-option="daily"]').click();
      await expect(sidebarNewsletter).toHaveAttribute("data-newsletter-cadence", "daily");

      audit.assertClean();
    } finally {
      await context.close();
    }
  });

  test("6. enforces trailing-slash redirect and 404 on invalid date & empty/invalid topic hub", async ({
    request,
  }) => {
    // 6a. Trailing-slash redirect (`/en/` -> `/en`, `/zh/` -> `/zh`)
    const enTrailing = await request.get("/en/", { maxRedirects: 0 });
    expect([301, 307, 308]).toContain(enTrailing.status());
    expect(enTrailing.headers()["location"]).toMatch(/\/en$/);

    const zhTrailing = await request.get("/zh/", { maxRedirects: 0 });
    expect([301, 307, 308]).toContain(zhTrailing.status());
    expect(zhTrailing.headers()["location"]).toMatch(/\/zh$/);

    // 6b. Invalid date -> 404 + noindex
    const invalidDateRes = await request.get("/en/daily/2026-99-99");
    expect(invalidDateRes.status()).toBe(404);
    expect(invalidDateRes.headers()["x-robots-tag"]).toContain("noindex");

    const unarchivedDateRes = await request.get("/en/daily/2020-01-01");
    expect(unarchivedDateRes.status()).toBe(404);

    // 6c. Unknown topic slug -> 404 + noindex
    const invalidTopicRes = await request.get("/en/topic/nonexistent-empty-hub");
    expect(invalidTopicRes.status()).toBe(404);
    expect(invalidTopicRes.headers()["x-robots-tag"]).toContain("noindex");

    // 6d. If any canonical topic has 0 signals in the built artifact (offline local-signals build),
    // verify falling through Static Assets into Worker returns genuine 404!
    const emptyCanonicalTopic = TOPIC_SLUGS.find(
      (slug) =>
        !existsSync(resolve(process.cwd(), `dist/client/en/topic/${slug}.html`))
    );
    if (emptyCanonicalTopic) {
      const emptyTopicRes = await request.get(
        `/en/topic/${emptyCanonicalTopic}`
      );
      expect(emptyTopicRes.status()).toBe(404);
      expect(emptyTopicRes.headers()["x-robots-tag"]).toContain("noindex");
    }
  });

  test("7. renders 4-locale /submit pages (0 EN CJK leak), /submit 307 redirect, form hydration & /api/submissions guardrails", async ({
    browser,
    baseURL,
    request,
  }) => {
    // 7a. Root /submit 307 locale redirect
    const defaultRedirect = await request.get("/submit", { maxRedirects: 0 });
    expect(defaultRedirect.status()).toBe(307);
    expect(defaultRedirect.headers()["location"]).toMatch(/\/en\/submit$/);

    const zhRedirect = await request.get("/submit", {
      maxRedirects: 0,
      headers: { "Accept-Language": "zh-CN,zh;q=0.9" },
    });
    expect(zhRedirect.status()).toBe(307);
    expect(zhRedirect.headers()["location"]).toMatch(/\/zh\/submit$/);

    // 7b. Real-browser verification across all 4 locales + client form validation
    const context = await browser.newContext({
      baseURL,
      viewport: { width: 1280, height: 800 },
    });
    const page = await context.newPage();
    const audit = await attachOfflineAndConsoleAudit(context, page);

    try {
      for (const loc of LOCALES) {
        const res = await page.goto(`/${loc}/submit`, {
          waitUntil: "networkidle",
        });
        expect(res?.status(), `/${loc}/submit status`).toBe(200);
        await waitForIslandsHydrated(page);
        await expect(page.locator("#submit-product-name")).toBeVisible();
        await expect(page.locator("#submit-badge-url")).toBeVisible();
        await expect(page.locator('[data-copy-badge-btn="true"]')).toBeVisible();

        if (loc === "en") {
          const fullEnText = await page.evaluate(() => {
            return [
              document.title,
              document
                .querySelector('meta[name="description"]')
                ?.getAttribute("content") ?? "",
              document.body.innerText,
            ].join(" ");
          });
          expect(
            CJK_RE.test(fullEnText),
            `/en/submit leaked CJK text: ${fullEnText.slice(0, 240)}`
          ).toBe(false);
        }
      }

      // Client-side validation rejects non-http(s) URL after Preact hydration
      await page.goto("/en/submit", { waitUntil: "networkidle" });
      await waitForIslandsHydrated(page);
      await page.locator("#submit-product-name").fill("Acme Copilot");
      await page.locator("#submit-product-url").fill("javascript:alert(1)");
      await page
        .locator("#submit-tagline")
        .fill("Automates invoice chasing for solo founders");
      await page.locator("#submit-contact-email").fill("founder@example.com");
      await page.locator('form button[type="submit"]').click();

      const alertBanner = page.locator('form [role="alert"]');
      await expect(alertBanner).toBeVisible();

      audit.assertClean();
    } finally {
      await context.close();
    }

    // 7c. Worker /api/submissions guardrails (invalid URL -> 400, honeypot -> 200 silent accept)
    const badUrlRes = await request.post("/api/submissions", {
      data: {
        productName: "Acme Copilot",
        productUrl: "javascript:alert(1)",
        tagline: "Automates invoice chasing for solo founders",
        contactEmail: "founder@example.com",
        locale: "en",
      },
    });
    expect(badUrlRes.status()).toBe(400);
    expect(badUrlRes.headers()["cache-control"]).toContain("no-store");
    const badUrlJson = (await badUrlRes.json()) as {
      ok: boolean;
      code?: string;
    };
    expect(badUrlJson.ok).toBe(false);
    expect(badUrlJson.code).toBe("INVALID_PRODUCT_URL");

    // Static SVG badges served directly by Workers Static Assets
    for (const theme of ["dark", "light"] as const) {
      const badgeRes = await request.get(`/badges/featured-${theme}.svg`);
      expect(badgeRes.status(), `/badges/featured-${theme}.svg status`).toBe(200);
      expect(badgeRes.headers()["content-type"]).toContain("image/svg+xml");
    }

    const honeypotRes = await request.post("/api/submissions", {
      data: {
        productName: "Bot App",
        productUrl: "https://example.com",
        tagline: "Spam tagline that hits hidden honeypot",
        contactEmail: "bot@example.com",
        locale: "en",
        website: "https://bot-trap.invalid",
      },
    });
    expect(honeypotRes.status()).toBe(200);
    expect(honeypotRes.headers()["cache-control"]).toContain("no-store");
    const honeypotJson = (await honeypotRes.json()) as {
      ok: boolean;
      status?: string;
    };
    expect(honeypotJson.ok).toBe(true);
    expect(honeypotJson.status).toBe("submitted");
  });

  test("8. verifies Weekly Revenue SSR/UI, XShare & Feedback modal dialogs, edge 308 canonicalization, search noindex & 10-source /en/about", async ({
    browser,
    baseURL,
    request,
  }) => {
    const context = await browser.newContext({
      baseURL,
      viewport: { width: 1280, height: 800 },
    });
    const page = await context.newPage();
    const audit = await attachOfflineAndConsoleAudit(context, page);

    try {
      // 8a. /en/about renders 10 Primary Signal Sources (including Microns.io & Skool) with 0 EN CJK leaks
      const aboutRes = await page.goto("/en/about", {
        waitUntil: "networkidle",
      });
      expect(aboutRes?.status()).toBe(200);
      await waitForIslandsHydrated(page);
      const aboutText = await page.evaluate(() => document.body.innerText);
      expect(aboutText).toContain("Microns.io");
      expect(aboutText).toContain("Skool");
      expect(CJK_RE.test(aboutText)).toBe(false);

      // 8b. Open XShareModal & FeedbackModal on /en, verify accessible dialog + Escape close
      await page.goto("/en", { waitUntil: "networkidle" });
      await waitForIslandsHydrated(page);

      const firstCard = page.locator("article[id^='sig-']").first();
      const firstSignalId = await firstCard.getAttribute("id");
      expect(firstSignalId).toMatch(/^sig-/);

      const xShareBtn = firstCard
        .locator(
          'button[aria-label*="Share" i], button[title*="Share" i], button[data-x-share-trigger="true"]'
        )
        .first();
      if ((await xShareBtn.count()) > 0) {
        await xShareBtn.click();
        const dialog = page.locator('[role="dialog"]').first();
        await expect(dialog).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
      }

      const feedbackBtn = page
        .locator('footer button, [data-feedback-trigger="true"]')
        .first();
      if ((await feedbackBtn.count()) > 0) {
        await feedbackBtn.scrollIntoViewIfNeeded();
        await feedbackBtn.click();
        const fbDialog = page.locator('[role="dialog"]').first();
        await expect(fbDialog).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(fbDialog).toHaveCount(0);
      }

      // 8c. Weekly Revenue landing & dynamic historical week SSR + .md Twin
      if (
        existsSync(
          resolve(process.cwd(), "dist/client/en/reports/weekly-revenue.html")
        )
      ) {
        const weeklyLandingRes = await page.goto(
          "/en/reports/weekly-revenue",
          { waitUntil: "networkidle" }
        );
        expect(weeklyLandingRes?.status()).toBe(200);
        await waitForIslandsHydrated(page);
        const weeklyLandingText = await page.evaluate(
          () => document.body.innerText
        );
        expect(CJK_RE.test(weeklyLandingText)).toBe(false);

        const archiveWeekLink = page
          .locator('a[href^="/en/reports/weekly-revenue/20"]')
          .first();
        if ((await archiveWeekLink.count()) > 0) {
          const weekHref = await archiveWeekLink.getAttribute("href");
          expect(weekHref).toMatch(
            /^\/en\/reports\/weekly-revenue\/\d{4}-W\d{2}$/
          );
          const dynWeekRes = await page.goto(weekHref!, {
            waitUntil: "networkidle",
          });
          expect(dynWeekRes?.status()).toBe(200);
          await waitForIslandsHydrated(page);
          const dynWeekText = await page.evaluate(
            () => document.body.innerText
          );
          expect(CJK_RE.test(dynWeekText)).toBe(false);

          const dynWeekMdRes = await request.get(`${weekHref!}.md`);
          expect(dynWeekMdRes.status()).toBe(200);
          expect(dynWeekMdRes.headers()["content-type"]).toContain(
            "text/markdown"
          );
          expect(dynWeekMdRes.headers()["link"]).toContain('rel="canonical"');
          expect(CJK_RE.test(await dynWeekMdRes.text())).toBe(false);
        }
      }

      // 8d. Live workerd gateway canonicalization & anti-indexing headers
      const pctSignalRes = await request.get(
        `/en/signal/encoded%2Dprefix-${firstSignalId}`,
        { maxRedirects: 0 }
      );
      expect(pctSignalRes.status()).toBe(308);
      expect(pctSignalRes.headers()["location"]).toBe(
        `/en/signal/encoded-prefix-${firstSignalId}`
      );

      const wrongPrefixRes = await request.get(
        `/en/signal/wrong-junk-prefix-${firstSignalId}`,
        { maxRedirects: 0 }
      );
      expect(wrongPrefixRes.status()).toBe(308);
      expect(wrongPrefixRes.headers()["location"]).toContain(firstSignalId!);

      const wrongPrefixMdRes = await request.get(
        `/en/signal/wrong-junk-prefix-${firstSignalId}.md`,
        { maxRedirects: 0 }
      );
      expect(wrongPrefixMdRes.status()).toBe(308);
      expect(wrongPrefixMdRes.headers()["location"]).toMatch(/\.md$/);

      const searchApiRes = await request.get(
        "/api/signals/search?q=AI&locale=en"
      );
      expect(searchApiRes.status()).toBe(200);
      expect(searchApiRes.headers()["x-robots-tag"]).toContain("noindex");

      audit.assertClean();
    } finally {
      await context.close();
    }
  });
});
