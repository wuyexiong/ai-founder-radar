import { truncateAtWordBoundary } from "@/lib/utils";
import { cleanText } from "../shared/html-text";
import { fetchWithTimeout, isSafeHttpsUrl } from "../shared/http-ssrf";
import { addScannedCountFromExternal } from "../shared/scan-counter";
import type { GitHubStats, RawFetchedItem } from "../shared/types";

// ============================================================================
// 3. GitHub 双轨独立配额：多语言 Trending 每日飙升榜 (10 条) + 近 7 日新锐 AI 开源黑马 (4 条)
// ============================================================================
const GH_TRENDING_LANGUAGES = ["", "typescript", "python", "rust", "go"] as const;

let ghTrendingMinDelayMs = 800;
let ghTrendingMaxDelayMs = 1200;

export function setExtraSourcesTimingForTests(
  overrides: {
    ghTrendingMinDelayMs?: number;
    ghTrendingMaxDelayMs?: number;
  } | null
): void {
  ghTrendingMinDelayMs = overrides?.ghTrendingMinDelayMs ?? 800;
  ghTrendingMaxDelayMs = overrides?.ghTrendingMaxDelayMs ?? 1200;
}

function sleepPoliteTrendingInterval(): Promise<void> {
  const span = Math.max(0, ghTrendingMaxDelayMs - ghTrendingMinDelayMs);
  const ms =
    ghTrendingMinDelayMs +
    (span > 0 ? Math.floor(Math.random() * (span + 1)) : 0);
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildGitHubTrendingUrl(lang: string): string {
  return lang
    ? `https://github.com/trending/${encodeURIComponent(lang)}?since=daily`
    : "https://github.com/trending?since=daily";
}

const GH_NOISE_PATTERN =
  /\b(gta|recompilation|cheat|hack|crack|leak|pirate|awesome-|interview|leetcode|roadmap|tutorial|course|curriculum|book|textbook|wallpaper|dotfiles|font|emulator|minecraft|roblox|pokemon|free-api|reverse-engineer)\b/i;

const GH_COMMERCIAL_AI_PATTERN =
  /\b(ai|agent|agents|llm|mcp|rag|voice|speech|tts|ocr|video|browser|scraper|crawl|workflow|automation|saas|crm|erp|billing|analytics|dashboard|editor|canvas|slides|pdf|markdown|email|seo|support|chat|copilot|sandbox|memory|eval|gateway|workspace|desktop|studio|sdk|platform|assistant)\b/i;

interface TrendingCandidateEntry {
  repoPath: string;
  url: string;
  description: string;
  langLabel: string;
  totalStars: number;
  starsToday: number;
}

export async function fetchGitHubTrending(
  trendingLimit = 10,
  breakoutLimit = 4,
  excludeUrls?: Set<string>
): Promise<RawFetchedItem[]> {
  const excludedLower = new Set(
    Array.from(excludeUrls ?? [], (u) => u.trim().toLowerCase())
  );
  const pickedLowerUrls = new Set<string>();
  const allTrendingStatsByUrl = new Map<
    string,
    { totalStars: number; starsToday: number }
  >();
  const trendingPicked: RawFetchedItem[] = [];
  const breakoutPicked: RawFetchedItem[] = [];

  const sevenDaysAgo = new Date(Date.now() - 7 * 86400 * 1000)
    .toISOString()
    .slice(0, 10);

  const fetchAllDailyTrendingPages = async (): Promise<string[]> => {
    const pages: string[] = [];
    for (let idx = 0; idx < GH_TRENDING_LANGUAGES.length; idx++) {
      if (idx > 0) {
        await sleepPoliteTrendingInterval();
      }
      const lang = GH_TRENDING_LANGUAGES[idx];
      try {
        const res = await fetchWithTimeout(
          buildGitHubTrendingUrl(lang),
          {},
          12000
        );
        if (res.ok) {
          pages.push(await res.text());
        }
      } catch {
        // 单个语言榜单超时或失败不影响其余语言池
      }
    }
    return pages;
  };

  const [trendingPagesRes, breakoutRes] = await Promise.allSettled([
    fetchAllDailyTrendingPages(),
    fetchWithTimeout(
      `https://api.github.com/search/repositories?q=created:>${sevenDaysAgo}+stars:>60&sort=stars&order=desc&per_page=40`,
      { headers: { Accept: "application/vnd.github+json" } },
      12000
    ),
  ]);

  // 3a. 独立配额池 A：多语言 GitHub Trending 每日飙升榜（按仓库 URL 去重并合并有效双指标）
  if (trendingPagesRes.status === "fulfilled" && trendingPagesRes.value.length > 0) {
    const candidateByLowerUrl = new Map<string, TrendingCandidateEntry>();

    for (const html of trendingPagesRes.value) {
      const articles =
        html.match(/<article class="Box-row"[\s\S]*?<\/article>/g) ?? [];
      addScannedCountFromExternal(articles.length);

      for (const art of articles) {
        const repoPath = art
          .match(/<h2[^>]*>[\s\S]*?<a[^>]+href="\/([^"\/]+\/[^"\/]+)"/)?.[1]
          ?.trim();
        if (!repoPath) continue;
        const repoUrl = `https://github.com/${repoPath}`;
        if (!isSafeHttpsUrl(repoUrl)) continue;
        const lowerUrl = repoUrl.toLowerCase();

        const descRaw =
          art.match(/<p[^>]*class="[^"]*col-9[^"]*"[^>]*>([\s\S]*?)<\/p>/)?.[1] ??
          art.match(/<p[^>]*>([\s\S]*?)<\/p>/)?.[1] ??
          "";
        const description = cleanText(descRaw);
        const lang =
          cleanText(
            art.match(
              /itemprop="programmingLanguage"[^>]*>([\s\S]*?)<\/span>/
            )?.[1] ?? ""
          ) || "Open Source";
        const starsTodayStr =
          art.match(/([\d,]+)\s+stars\s+today/i)?.[1] ?? "0";
        const starsToday = Number(starsTodayStr.replace(/,/g, "")) || 0;
        const totalStarsStr =
          art.match(/href="\/[^"]+\/stargazers"[^>]*>([\s\S]*?)<\/a>/)?.[1] ??
          "";
        const totalStars =
          Number(cleanText(totalStarsStr).replace(/,/g, "")) || starsToday;

        const prevStats = allTrendingStatsByUrl.get(lowerUrl);
        allTrendingStatsByUrl.set(lowerUrl, {
          totalStars: Math.max(prevStats?.totalStars ?? 0, totalStars),
          starsToday: Math.max(prevStats?.starsToday ?? 0, starsToday),
        });

        if (excludedLower.has(lowerUrl)) continue;
        const blob = `${repoPath} ${description}`;
        if (GH_NOISE_PATTERN.test(blob)) continue;

        const existing = candidateByLowerUrl.get(lowerUrl);
        if (existing) {
          existing.totalStars = Math.max(existing.totalStars, totalStars);
          existing.starsToday = Math.max(existing.starsToday, starsToday);
          if (!existing.description && description) {
            existing.description = description;
          }
          if (
            existing.langLabel === "Open Source" &&
            lang !== "Open Source"
          ) {
            existing.langLabel = lang;
          }
          continue;
        }

        candidateByLowerUrl.set(lowerUrl, {
          repoPath,
          url: repoUrl,
          description,
          langLabel: lang,
          totalStars,
          starsToday,
        });
      }
    }

    const sortedTrending = Array.from(candidateByLowerUrl.values())
      .sort(
        (a, b) => b.starsToday - a.starsToday || b.totalStars - a.totalStars
      )
      .slice(0, trendingLimit);

    for (const entry of sortedTrending) {
      pickedLowerUrls.add(entry.url.toLowerCase());
      const githubStats: GitHubStats = {
        totalStars: entry.totalStars,
        starsDelta: entry.starsToday,
        deltaKind: "today",
      };
      trendingPicked.push({
        title: entry.description
          ? `${entry.repoPath} — ${truncateAtWordBoundary(entry.description, 220)}`
          : entry.repoPath,
        summary: `GitHub Trending Daily (${entry.langLabel}, ★ ${entry.totalStars.toLocaleString("en-US")}, +${entry.starsToday.toLocaleString("en-US")} stars today): ${
          entry.description || entry.repoPath
        }`,
        url: entry.url,
        sourcePlatform: "github",
        sourceSublabel: "GitHub Trending",
        rawMetric: `★ ${formatCompactCount(entry.totalStars)} (+${formatDeltaCount(entry.starsToday)} 今日)`,
        publishedAt: new Date().toISOString(),
        githubStats,
      });
    }
  }

  // 3b. 独立配额池 B：近 7 天新诞生的高星爆发 AI / 工具仓库（专挖超早期可商业化黑马）
  if (breakoutRes.status === "fulfilled" && breakoutRes.value.ok) {
    const json = (await breakoutRes.value.json()) as {
      items?: Array<{
        full_name: string;
        html_url: string;
        description?: string | null;
        stargazers_count?: number;
        language?: string | null;
        homepage?: string | null;
        topics?: string[];
        license?: { spdx_id?: string | null } | null;
        created_at?: string;
      }>;
    };

    const items = json.items ?? [];
    addScannedCountFromExternal(items.length);

    const breakoutCandidates: Array<RawFetchedItem & { rankScore: number }> = [];
    const seenBreakoutLower = new Set<string>();

    for (const repo of items) {
      const repoUrl = repo.html_url;
      if (!repoUrl || !isSafeHttpsUrl(repoUrl)) continue;
      const lowerUrl = repoUrl.toLowerCase();
      if (
        excludedLower.has(lowerUrl) ||
        pickedLowerUrls.has(lowerUrl) ||
        seenBreakoutLower.has(lowerUrl)
      ) {
        continue;
      }

      const desc = (repo.description ?? "").trim();
      if (desc.length < 20) continue;
      const topicsStr = (repo.topics ?? []).join(" ");
      const blob = `${repo.full_name} ${desc} ${topicsStr}`;

      if (GH_NOISE_PATTERN.test(blob)) continue;
      if (!GH_COMMERCIAL_AI_PATTERN.test(blob)) continue;

      const stars = repo.stargazers_count ?? 0;
      const licenseId = repo.license?.spdx_id ?? "";
      const isPermissive = /^(MIT|Apache-2\.0|BSD-2-Clause|BSD-3-Clause|ISC)$/i.test(
        licenseId
      );
      const hasDemoSite = Boolean(
        repo.homepage &&
          isSafeHttpsUrl(repo.homepage) &&
          !/github\.com/i.test(repo.homepage)
      );

      const rankScore =
        stars * 0.85 + (isPermissive ? 35 : 0) + (hasDemoSite ? 20 : 0);

      const trendingMatch = allTrendingStatsByUrl.get(lowerUrl);
      let githubStats: GitHubStats;
      let rawMetric: string;
      const createdTs = repo.created_at ? Date.parse(repo.created_at) : NaN;
      const ageDays = Number.isFinite(createdTs)
        ? Math.max(1, (Date.now() - createdTs) / (86400 * 1000))
        : 7;

      if (trendingMatch && trendingMatch.starsToday > 0) {
        const mergedTotal = Math.max(stars, trendingMatch.totalStars);
        githubStats = {
          totalStars: mergedTotal,
          starsDelta: trendingMatch.starsToday,
          deltaKind: "today",
        };
        rawMetric = `★ ${formatCompactCount(mergedTotal)} (+${formatDeltaCount(trendingMatch.starsToday)} 今日)`;
      } else {
        const starsPerDay = Math.max(1, Math.round(stars / ageDays));
        githubStats = {
          totalStars: stars,
          starsDelta: starsPerDay,
          deltaKind: "per_day",
        };
        rawMetric = `★ ${formatCompactCount(stars)} (+${formatDeltaCount(starsPerDay)}/日)`;
      }

      seenBreakoutLower.add(lowerUrl);
      breakoutCandidates.push({
        title: `${repo.full_name} — ${truncateAtWordBoundary(desc, 220)}`,
        summary: `7-Day Breakout Open-Source Repo (${
          repo.language ?? "AI"
        }, ★ ${stars}, License: ${licenseId || "Custom"}${
          hasDemoSite ? `, Website: ${repo.homepage}` : ""
        }): ${desc}`,
        url: repoUrl,
        sourcePlatform: "github",
        sourceSublabel: "GitHub 7日新锐",
        rawMetric,
        publishedAt: repo.created_at || new Date().toISOString(),
        githubStats,
        launchMeta: {
          ...(hasDemoSite && repo.homepage
            ? { productUrl: repo.homepage.trim() }
            : {}),
          discussionUrl: repoUrl,
          ...(repo.created_at ? { launchedAt: repo.created_at } : {}),
          ageDays: Math.max(1, Math.round(ageDays)),
          ageKind: "repo_created",
        },
        rankScore,
      });
    }

    breakoutCandidates
      .sort((a, b) => b.rankScore - a.rankScore)
      .slice(0, breakoutLimit)
      .forEach(({ rankScore: _r, ...item }) => breakoutPicked.push(item));
  }

  return [...trendingPicked, ...breakoutPicked];
}

function formatCompactCount(n: number): string {
  const safe = Math.max(0, Math.round(n));
  if (safe >= 1000) return `${(safe / 1000).toFixed(1)}k`;
  return String(safe);
}

function formatDeltaCount(n: number): string {
  const safe = Math.max(0, Math.round(n));
  if (safe >= 10_000) return `${(safe / 1000).toFixed(1)}k`;
  return safe.toLocaleString("en-US");
}
