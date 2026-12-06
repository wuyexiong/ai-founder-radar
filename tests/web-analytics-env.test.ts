import "./helpers/env-guard";
import assert from "node:assert/strict";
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
});
