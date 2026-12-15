import "./helpers/env-guard";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import { LOCALES } from "../src/i18n/config";
import { getPrivacyDocCopy } from "../src/i18n/static-docs";
import { mergeAstroServerEnvLayers } from "../src/lib/runtime-env";

describe("Cloudflare Web Analytics env resolution & privacy disclosure", () => {
  it("ignores blank process.env and cfEnv values so .env.production tokens are preserved", () => {
    const merged = mergeAstroServerEnvLayers({
      processEnv: {
        NEXT_PUBLIC_CF_BEACON_TOKEN: "",
        NEXT_PUBLIC_POSTHOG_KEY: "   ",
        NEXT_PUBLIC_GA_ID: "G-FROMPROC1",
      },
      metaEnv: {
        NEXT_PUBLIC_CF_BEACON_TOKEN: "951b08b335184641b9dba9807271c5ce",
        NEXT_PUBLIC_POSTHOG_KEY: "phc_from_meta",
        NEXT_PUBLIC_GA_ID: "G-FROMMETA1",
      },
      cfEnv: {
        NEXT_PUBLIC_CF_BEACON_TOKEN: "",
        NEXT_PUBLIC_POSTHOG_KEY: "phc_from_cf",
      },
    });

    assert.equal(
      merged.NEXT_PUBLIC_CF_BEACON_TOKEN,
      "951b08b335184641b9dba9807271c5ce",
      "Blank process.env / cfEnv values must not shadow .env.production tokens"
    );
    assert.equal(
      merged.NEXT_PUBLIC_POSTHOG_KEY,
      "phc_from_cf",
      "Non-empty Cloudflare runtime env must take precedence over metaEnv"
    );
    assert.equal(
      merged.NEXT_PUBLIC_GA_ID,
      "G-FROMPROC1",
      "Non-empty process.env must override metaEnv when cfEnv is absent"
    );
  });

  it("discloses Cloudflare Web Analytics across all 4 locales without stale Vercel references", () => {
    for (const locale of LOCALES) {
      const privacyText = JSON.stringify(getPrivacyDocCopy(locale));
      assert.ok(
        privacyText.includes("Cloudflare Web Analytics"),
        `Locale ${locale} privacy copy must reference Cloudflare Web Analytics`
      );
      assert.equal(
        privacyText.includes("Vercel Web Analytics"),
        false,
        `Locale ${locale} privacy copy must not retain stale Vercel Web Analytics copy`
      );
    }
  });

  it("defers PostHog/GA/Clarity script loading past window.onload with lean PostHog options and offscreen rendering guards", () => {
    const baseLayout = readFileSync(
      resolve(process.cwd(), "src/layouts/BaseLayout.astro"),
      "utf8"
    );
    assert.ok(
      baseLayout.includes('window.addEventListener("load",schedule,{once:true})'),
      "BaseLayout.astro must defer third-party analytics script injection until after window load"
    );
    assert.ok(
      baseLayout.includes("requestIdleCallback(boot"),
      "BaseLayout.astro must schedule third-party analytics inside requestIdleCallback after load"
    );
    assert.ok(
      baseLayout.includes("autocapture:false") &&
        baseLayout.includes("disable_session_recording:true") &&
        baseLayout.includes("disable_surveys:true") &&
        baseLayout.includes("disable_external_dependency_loading:true"),
      "PostHog init must disable heavy autocapture/recording/survey/external bundles"
    );
    assert.equal(
      baseLayout.includes('<script\n            is:inline\n            async\n            src={`https://www.googletagmanager.com/gtag/js'),
      false,
      "GA4 script must not load eagerly before window.onload"
    );

    const globalCss = readFileSync(
      resolve(process.cwd(), "src/styles/global.css"),
      "utf8"
    );
    assert.ok(
      globalCss.includes(".cv-auto-card") &&
        globalCss.includes("content-visibility: auto"),
      "global.css must define .cv-auto-card with content-visibility: auto"
    );

    const headersTxt = readFileSync(
      resolve(process.cwd(), "public/_headers"),
      "utf8"
    );
    for (const locale of LOCALES) {
      assert.ok(
        headersTxt.includes(`\n/${locale}\n  Cache-Control: public, max-age=300, s-maxage=3600, stale-while-revalidate=86400`),
        `public/_headers must cache static /${locale} homepage`
      );
      assert.ok(
        headersTxt.includes(`\n/${locale}/*\n  Cache-Control: public, max-age=300, s-maxage=3600, stale-while-revalidate=86400`),
        `public/_headers must cache static /${locale}/* pages`
      );
    }
    const headerRuleCount = headersTxt
      .split("\n")
      .filter((line) => /^\s+\S/.test(line)).length;
    assert.ok(
      headerRuleCount <= 100,
      `public/_headers header lines (${headerRuleCount}) must stay within Cloudflare's 100-rule cap`
    );
  });
});
