import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ALL_OPS_SECTIONS,
  calcDeltaPct,
  deriveRootZoneName,
  formatBeijingTime,
  formatBytes,
  formatPct,
  loadWranglerProjectMeta,
  parseOpsArgs,
  parseSourceBreakdownZeroes,
  stripJsonComments,
  summarizeSql,
} from "../scripts/ops-check";

describe("scripts/ops-check helpers", () => {
  it("parses CLI flags and defaults cleanly", () => {
    const def = parseOpsArgs([]);
    assert.deepEqual(def.sections, [...ALL_OPS_SECTIONS]);
    assert.equal(def.limit, 10);
    assert.equal(def.json, false);
    assert.equal(def.local, false);
    assert.equal(def.checkFts, false);
    assert.equal(def.help, false);

    const custom = parseOpsArgs([
      "--only=submissions,d1,submissions",
      "--limit=25",
      "--json",
      "--local",
      "--check-fts",
    ]);
    assert.deepEqual(custom.sections, ["submissions", "d1"]);
    assert.equal(custom.limit, 25);
    assert.equal(custom.json, true);
    assert.equal(custom.local, true);
    assert.equal(custom.checkFts, true);

    assert.throws(() => parseOpsArgs(["--only=unknown"]), /Invalid --only/);
    assert.throws(() => parseOpsArgs(["--limit=0"]), /Invalid --limit/);
    assert.throws(() => parseOpsArgs(["--limit=999"]), /Invalid --limit/);
  });

  it("derives root zone name and parses wrangler.jsonc metadata", () => {
    assert.equal(deriveRootZoneName("radar.aibuildon.com"), "aibuildon.com");
    assert.equal(deriveRootZoneName("aibuildon.com"), "aibuildon.com");
    assert.equal(
      stripJsonComments('{\n // comment\n "url": "https://a.com" /* block */\n}').includes(
        "https://a.com"
      ),
      true
    );

    const meta = loadWranglerProjectMeta(process.cwd());
    assert.equal(meta.workerName, "ai-founder-radar");
    assert.equal(meta.databaseName, "ai-founder-radar-db");
    assert.equal(meta.siteHost, "radar.aibuildon.com");
    assert.equal(meta.zoneName, "aibuildon.com");
  });

  it("formats timestamps, percentages, byte sizes, and zero-fetched sources", () => {
    assert.equal(formatBeijingTime("2026-12-15T15:22:58.093Z"), "2026-12-15 23:22");
    assert.equal(formatBeijingTime(null), "-");

    assert.equal(calcDeltaPct(150, 100), 50);
    assert.equal(calcDeltaPct(80, 100), -20);
    assert.equal(calcDeltaPct(10, 0), null);

    assert.equal(formatPct(133704, 5_000_000), 2.67);
    assert.equal(formatBytes(25 * 1024 * 1024), "25.00 MB");
    assert.equal(formatBytes(null), "N/A");

    assert.equal(summarizeSql("SELECT   a,\n  b FROM t", 100), "SELECT a, b FROM t");
    assert.equal(summarizeSql("0123456789", 5), "0123…");

    const zeroes = parseSourceBreakdownZeroes(
      JSON.stringify({
        producthunt: { quota: 15, fetched: 15, inserted: 15 },
        indiehackers: { quota: 6, fetched: 0, inserted: 0 },
        appstore: { quota: 0, fetched: 0, inserted: 0 },
      })
    );
    assert.deepEqual(zeroes, ["indiehackers"]);
  });
});
