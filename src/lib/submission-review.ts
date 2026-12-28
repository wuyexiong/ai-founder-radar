import { createHash } from "node:crypto";
import { type D1Executor, resolveEnvString } from "@/db/d1";
import { getSiteUrl, isValidLocale, type Locale } from "@/i18n/config";
import { distillRawItem } from "@/lib/ai-distiller";
import { canonicalizeUrl } from "@/lib/collectors/url-canonical";
import {
  buildHubStatsRefreshStatements,
  buildSignalUpsertStatements,
  type D1SignalWriteRecord,
  refreshCorpusRuntimeSnapshot,
} from "@/lib/d1-write-helpers";
import {
  generateRandomHexToken,
  hasResendConfigured,
  MAX_DAILY_CONFIRM_EMAILS,
  normalizeNewsletterCadence,
  sendConfirmationEmail,
} from "@/lib/newsletter";
import { matchCanonicalTopics } from "@/lib/seo-taxonomy";
import { buildFeaturedBadgeSnippets } from "@/lib/submissions";
import { getShanghaiDateKey } from "@/lib/sync-schedule";
import { buildSignalSeoSlug } from "@/lib/utils";
import { toTraditionalTw } from "@/lib/zh-convert";
import type { SignalTranslations, SourcePlatform } from "@/types/signal";

const DEFAULT_RESEND_FROM =
  "AI Founder Radar <digest@mail.aibuildon.com>";

export interface ProductSubmissionRecord {
  id: string;
  product_name: string;
  product_url: string;
  tagline: string;
  metrics_proof: string;
  badge_url?: string | null;
  contact_email: string;
  tier: "free" | "featured" | string;
  locale: string;
  status: "pending" | "approved" | "featured" | "rejected" | string;
  submitter_ip_hash: string | null;
  created_at: string;
}

export type SubmissionAuthenticityKind =
  | "verified_founder"
  | "indie_founder"
  | "sandbox_demo"
  | "directory_agency";

export interface SubmissionAuthenticityVerdict {
  kind: SubmissionAuthenticityKind;
  badge: string;
  domainMatched: boolean;
  hasProofOrBadge: boolean;
  sharedIpCount: number;
  reason: string;
}

const SANDBOX_HOST_RE =
  /(?:^|\.)(?:chatgpt\.site|pages\.dev|vercel\.app|netlify\.app|ngrok-free\.app|ngrok\.io|trycloudflare\.com|github\.io|herokuapp\.com|onrender\.com|railway\.app)$/i;

const PERSONAL_EMAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "qq.com",
  "foxmail.com",
  "163.com",
  "126.com",
  "icloud.com",
  "me.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "yahoo.com",
  "yahoo.co.jp",
  "proton.me",
  "protonmail.com",
  "hey.com",
]);

export function extractRegistrableRootDomain(rawHostOrUrl: string): string {
  const trimmed = rawHostOrUrl.trim().toLowerCase();
  if (!trimmed) return "";
  let host = trimmed;
  try {
    if (trimmed.includes("://")) {
      host = new URL(trimmed).hostname.toLowerCase();
    } else if (trimmed.includes("@")) {
      host = trimmed.split("@").pop() ?? "";
    }
  } catch {
    return "";
  }
  const clean = host.replace(/^www\./, "").replace(/\.$/, "");
  const parts = clean.split(".").filter(Boolean);
  if (parts.length <= 2) return parts.join(".");
  const secondLevelCcTlds = new Set(["co.uk", "co.jp", "com.cn", "com.tw", "com.hk", "com.au"]);
  const lastTwo = parts.slice(-2).join(".");
  if (secondLevelCcTlds.has(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join(".");
  }
  return lastTwo;
}

export function buildIpRootDomainCounts(
  rows: readonly ProductSubmissionRecord[]
): Map<string, number> {
  const domainsByIp = new Map<string, Set<string>>();
  for (const row of rows) {
    const ip = row.submitter_ip_hash?.trim();
    if (!ip) continue;
    const root = extractRegistrableRootDomain(row.product_url) || row.product_name.toLowerCase();
    let set = domainsByIp.get(ip);
    if (!set) {
      set = new Set();
      domainsByIp.set(ip, set);
    }
    set.add(root);
  }
  const counts = new Map<string, number>();
  for (const [ip, set] of domainsByIp.entries()) {
    counts.set(ip, set.size);
  }
  return counts;
}

export function classifySubmissionAuthenticity(
  row: ProductSubmissionRecord,
  ipDistinctDomainsMap?: ReadonlyMap<string, number>
): SubmissionAuthenticityVerdict {
  const productRoot = extractRegistrableRootDomain(row.product_url);
  const emailRoot = extractRegistrableRootDomain(row.contact_email);
  let productHost = "";
  let rawQuery = "";
  try {
    const parsed = new URL(row.product_url);
    productHost = parsed.hostname.toLowerCase().replace(/^www\./, "");
    rawQuery = parsed.search.toLowerCase();
  } catch {
    productHost = productRoot;
  }

  const sharedIpCount =
    (row.submitter_ip_hash && ipDistinctDomainsMap?.get(row.submitter_ip_hash)) ||
    1;
  const hasProofOrBadge =
    Boolean(row.metrics_proof?.trim()) || Boolean(row.badge_url?.trim());
  const domainMatched =
    Boolean(productRoot) &&
    Boolean(emailRoot) &&
    !PERSONAL_EMAIL_DOMAINS.has(emailRoot) &&
    productRoot === emailRoot;

  if (SANDBOX_HOST_RE.test(productHost)) {
    return {
      kind: "sandbox_demo",
      badge: "⚠️ 临时预览域 Sandbox",
      domainMatched,
      hasProofOrBadge,
      sharedIpCount,
      reason: `Temporary preview host (${productHost}); recommend custom domain before indexing`,
    };
  }

  if (
    sharedIpCount >= 2 ||
    rawQuery.includes("from=directory") ||
    rawQuery.includes("submitsaas")
  ) {
    return {
      kind: "directory_agency",
      badge: "🤖 批量代投/导航 Agency",
      domainMatched,
      hasProofOrBadge,
      sharedIpCount,
      reason:
        sharedIpCount >= 2
          ? `Same IP submitted ${sharedIpCount} distinct domains`
          : "Directory referral tracking query detected",
    };
  }

  if (domainMatched || hasProofOrBadge) {
    return {
      kind: "verified_founder",
      badge: "✅ 高可信创始人 Verified",
      domainMatched,
      hasProofOrBadge,
      sharedIpCount,
      reason: domainMatched
        ? `Corporate email matches product domain (${emailRoot})`
        : "Provided verifiable metrics proof or backlink badge",
    };
  }

  return {
    kind: "indie_founder",
    badge: "👤 独立开发者 Indie",
    domainMatched: false,
    hasProofOrBadge: false,
    sharedIpCount,
    reason: `Custom domain (${productRoot || productHost}) with personal founder email`,
  };
}

export function deriveSubmissionSignalId(productUrl: string): string {
  const canon = canonicalizeUrl(productUrl) || productUrl.trim().toLowerCase();
  const digest = createHash("sha256")
    .update(`afr-community-sub:${canon}`)
    .digest("hex")
    .slice(0, 12);
  return `sig-${digest}`;
}

export function inferSubmissionPlatform(productUrl: string): SourcePlatform {
  try {
    const host = new URL(productUrl).hostname.toLowerCase();
    if (host.endsWith("apps.apple.com")) return "appstore";
    if (host === "github.com" || host.endsWith(".github.com")) return "github";
    if (host === "microns.io" || host.endsWith(".microns.io")) return "microns";
    if (host === "skool.com" || host.endsWith(".skool.com")) return "skool";
    if (host === "empireflippers.com" || host.endsWith(".empireflippers.com")) {
      return "empireflippers";
    }
    if (host === "apify.com" || host.endsWith(".apify.com")) return "apify";
    if (host === "apps.shopify.com") return "shopifyapps";
  } catch {
    // ignore
  }
  return "indiehackers";
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const APPROVAL_EMAIL_COPY: Record<
  Locale,
  {
    subject: (name: string) => string;
    heading: (name: string) => string;
    intro: string;
    cta: string;
    badgeHeading: string;
    badgeDesc: string;
    htmlLabel: string;
    mdLabel: string;
  }
> = {
  en: {
    subject: (name) => `🎉 ${name} is now live on AI Founder Radar!`,
    heading: (name) => `${name} has been approved & published`,
    intro:
      "Your product passed our editorial review and now has a permanent 4-locale SEO & AI-search breakdown page on AI Founder Radar.",
    cta: "View Your Live Radar Page →",
    badgeHeading: "Embed Your Official 'Featured on AI Founder Radar' Badge",
    badgeDesc:
      "Add this lightweight SVG badge to your landing page footer or GitHub README to showcase your listing and boost founder trust:",
    htmlLabel: "HTML Snippet",
    mdLabel: "Markdown Snippet",
  },
  zh: {
    subject: (name) => `🎉 「${name}」已正式收录至 AI Founder Radar！`,
    heading: (name) => `恭喜！「${name}」已通过审核并上线`,
    intro:
      "你的产品已通过编辑部审核，现已在 AI Founder Radar 生成永久的中/英/繁/日四语种商业拆解与 AI 搜索（GEO）索引页。",
    cta: "查看你的产品专属收录页 →",
    badgeHeading: "佩戴「Featured on AI Founder Radar」官方收录徽章",
    badgeDesc:
      "将下方轻量 SVG 徽章代码粘贴到你的官网页脚或 GitHub README，展示官方收录背书：",
    htmlLabel: "官网 HTML 代码",
    mdLabel: "GitHub Markdown 代码",
  },
  "zh-TW": {
    subject: (name) => `🎉 「${name}」已正式收錄至 AI Founder Radar！`,
    heading: (name) => `恭喜！「${name}」已通過審核並上線`,
    intro:
      "你的產品已通過編輯部審核，現已在 AI Founder Radar 產生永久的中/英/繁/日四語種商業拆解與 AI 搜尋（GEO）索引頁。",
    cta: "檢視你的產品專屬收錄頁 →",
    badgeHeading: "佩戴「Featured on AI Founder Radar」官方收錄徽章",
    badgeDesc:
      "將下方輕量 SVG 徽章程式碼貼至你的官網頁尾或 GitHub README，展示官方收錄背書：",
    htmlLabel: "官網 HTML 程式碼",
    mdLabel: "GitHub Markdown 程式碼",
  },
  ja: {
    subject: (name) => `🎉 「${name}」が AI Founder Radar に掲載されました！`,
    heading: (name) => `「${name}」の審査が完了し公開されました`,
    intro:
      "ご申請いただいたプロダクトが編集部審査を通過し、AI Founder Radar 上に4言語対応（日・英・簡・繁）の常設SEO＆AI検索ページとして公開されました。",
    cta: "公開された掲載ページを見る →",
    badgeHeading: "公式「Featured on AI Founder Radar」バッジの埋め込みコード",
    badgeDesc:
      "公式サイトのフッターや GitHub README に以下の軽量 SVG バッジを設置して掲載実績をアピールできます：",
    htmlLabel: "HTML コード",
    mdLabel: "Markdown コード",
  },
};

export async function sendSubmissionApprovedEmail(params: {
  to: string;
  productName: string;
  locale: Locale;
  seoSlug: string;
  env?: Record<string, unknown> | null;
  fetchImpl?: typeof globalThis.fetch;
}): Promise<boolean> {
  if (!hasResendConfigured(params.env)) return false;
  const apiKey = resolveEnvString(params.env, "RESEND_API_KEY");
  if (!apiKey) return false;

  const siteUrl = getSiteUrl(params.env);
  const copy = APPROVAL_EMAIL_COPY[params.locale] ?? APPROVAL_EMAIL_COPY.en;
  const detailUrl = `${siteUrl}/${params.locale}/signal/${encodeURIComponent(params.seoSlug)}`;
  const badge = buildFeaturedBadgeSnippets({
    siteUrl,
    locale: params.locale,
    theme: "dark",
  });
  const from =
    resolveEnvString(params.env, "RESEND_FROM_EMAIL") || DEFAULT_RESEND_FROM;

  const html = `<!DOCTYPE html>
<html>
<body style="margin:0;padding:24px 16px;background:#F8FAFC;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0F172A;">
  <div style="max-width:580px;margin:0 auto;background:#FFFFFF;border:1px solid #E2E8F0;border-radius:12px;padding:28px;">
    <div style="font-size:12.5px;font-weight:700;color:#2563EB;letter-spacing:0.03em;margin-bottom:8px;">AI FOUNDER RADAR</div>
    <h1 style="margin:0 0 12px;font-size:20px;line-height:1.4;color:#0F172A;">${escapeHtml(copy.heading(params.productName))}</h1>
    <p style="margin:0 0 20px;font-size:14px;line-height:1.65;color:#334155;">${escapeHtml(copy.intro)}</p>
    <a href="${escapeHtml(detailUrl)}" style="display:inline-block;background:#2563EB;color:#FFFFFF;text-decoration:none;font-size:13.5px;font-weight:600;padding:11px 20px;border-radius:8px;">${escapeHtml(copy.cta)}</a>
    <hr style="border:none;border-top:1px solid #E2E8F0;margin:24px 0 18px;" />
    <h2 style="margin:0 0 8px;font-size:15px;color:#0F172A;">${escapeHtml(copy.badgeHeading)}</h2>
    <p style="margin:0 0 12px;font-size:13px;line-height:1.6;color:#475569;">${escapeHtml(copy.badgeDesc)}</p>
    <div style="font-size:11.5px;font-weight:600;color:#64748B;margin-bottom:4px;">${escapeHtml(copy.htmlLabel)}:</div>
    <pre style="margin:0 0 12px;padding:10px 12px;background:#F1F5F9;border-radius:8px;font-size:11.5px;overflow-x:auto;white-space:pre-wrap;word-break:break-all;color:#0F172A;">${escapeHtml(badge.html)}</pre>
    <div style="font-size:11.5px;font-weight:600;color:#64748B;margin-bottom:4px;">${escapeHtml(copy.mdLabel)}:</div>
    <pre style="margin:0;padding:10px 12px;background:#F1F5F9;border-radius:8px;font-size:11.5px;overflow-x:auto;white-space:pre-wrap;word-break:break-all;color:#0F172A;">${escapeHtml(badge.markdown)}</pre>
  </div>
</body>
</html>`;

  const text = `${copy.heading(params.productName)}\n\n${copy.intro}\n\n${copy.cta} ${detailUrl}\n\n---\n${copy.badgeHeading}\n${copy.htmlLabel}:\n${badge.html}\n\n${copy.mdLabel}:\n${badge.markdown}`;

  try {
    const fetchFn = params.fetchImpl ?? globalThis.fetch;
    const res = await fetchFn("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [params.to],
        subject: copy.subject(params.productName),
        html,
        text,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export function buildDeterministicSubmissionSignalRecord(params: {
  submission: ProductSubmissionRecord;
  mode: "approved" | "featured";
  dateKey?: string;
  scoreOverride?: number;
}): D1SignalWriteRecord {
  const { submission, mode } = params;
  const dateKey = params.dateKey ?? getShanghaiDateKey();
  const id = deriveSubmissionSignalId(submission.product_url);
  const canonUrl =
    canonicalizeUrl(submission.product_url) || submission.product_url.trim();
  const sourcePlatform = inferSubmissionPlatform(canonUrl);
  const sourceSublabel =
    mode === "featured" ? "Featured Launch" : "Community Launch";
  const hasProof = Boolean(submission.metrics_proof?.trim());
  const defaultScore =
    mode === "featured" ? 8.8 : hasProof ? 8.3 : 8.0;
  const score =
    typeof params.scoreOverride === "number" &&
    Number.isFinite(params.scoreOverride)
      ? Math.min(10, Math.max(6.5, Number(params.scoreOverride.toFixed(1))))
      : defaultScore;

  const cleanName = submission.product_name.trim();
  const cleanTagline = submission.tagline.trim();
  const cleanProof = submission.metrics_proof?.trim() ?? "";
  const cjkRe = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/;
  const hasCjkInName = cjkRe.test(cleanName);
  const hasCjkInTagline = cjkRe.test(cleanTagline);
  const hasCjkInProof = cjkRe.test(cleanProof);
  const safeEnBrand = hasCjkInName
    ? (() => {
        try {
          return new URL(canonUrl).hostname.replace(/^www\./i, "");
        } catch {
          return "Community Product";
        }
      })()
    : cleanName;
  const enTitle = `${safeEnBrand} — Indie AI & Micro-SaaS Launch`;
  const enWhat = hasCjkInTagline
    ? `${safeEnBrand} (${canonUrl}) is an independent founder-submitted product featured on AI Founder Radar.`
    : `${safeEnBrand}: ${cleanTagline}`;
  const enBiz =
    hasProof && !hasCjkInProof
      ? `Founder-disclosed traction / proof: ${cleanProof.slice(0, 180)}`
      : "Direct founder launch targeting a focused workflow wedge with lean indie distribution.";
  const enTakeaway =
    "Audit the landing page positioning, pricing conversion flow, and narrow vertical ICP wedge.";
  const enBadge = mode === "featured" ? "Featured" : "Community";

  const zhTitle = hasCjkInTagline ? `${cleanName}：${cleanTagline.slice(0, 46)}` : `${cleanName} — 独立创始人自荐新品`;
  const zhWhat = `${cleanName}：${cleanTagline}`;
  const zhBiz = hasProof
    ? `创始人提交验证线索：${cleanProof.slice(0, 180)}`
    : "独立创始人一线自荐产品，切入垂直细分场景实现轻量化冷启动。";
  const zhTakeaway = "建议拆解其落地页价值主张、定价转化漏斗与早期种子用户冷启动路径。";
  const zhBadge = mode === "featured" ? "精选置顶" : "社区自荐";

  const jaTitle = `${cleanName} — 個人開発コミュニティ掲載プロダクト`;
  const jaWhat = hasCjkInTagline && submission.locale === "ja"
    ? `${cleanName}：${cleanTagline}`
    : `${cleanName} (${canonUrl}) は創業者から直接申請・審査通過した注目ツールです。`;
  const jaBiz = "ニッチな業務課題に特化した個人開発・スモールチームの商用プロダクト事例。";
  const jaTakeaway = "LPの訴求軸、価格設計、初期ユーザーの獲得導線を参考にできます。";
  const jaBadge = mode === "featured" ? "注目掲載" : "コミュニティ";

  const tags = ["#IndieLaunch", "#MicroSaaS"];
  const translations: SignalTranslations = {
    en: {
      title: enTitle,
      whatItIs: enWhat,
      businessSignal: enBiz,
      indieTakeaway: enTakeaway,
      metricsBadge: enBadge,
      tags,
    },
    "zh-TW": {
      title: toTraditionalTw(zhTitle),
      whatItIs: toTraditionalTw(zhWhat),
      businessSignal: toTraditionalTw(zhBiz),
      indieTakeaway: toTraditionalTw(zhTakeaway),
      metricsBadge: toTraditionalTw(zhBadge),
      tags,
    },
    ja: {
      title: jaTitle,
      whatItIs: jaWhat,
      businessSignal: jaBiz,
      indieTakeaway: jaTakeaway,
      metricsBadge: jaBadge,
      tags,
    },
    _meta: {
      productUrl: canonUrl,
    },
  };

  const topics = matchCanonicalTopics({
    titleZh: zhTitle,
    titleOrig: cleanName,
    whatItIs: zhWhat,
    businessSignal: zhBiz,
    indieTakeaway: zhTakeaway,
    tags,
    sourcePlatform,
    sourceSublabel,
    translations,
  });

  const seoSlug = buildSignalSeoSlug({
    id,
    enTitle,
    titleOrig: cleanName,
    metricsBadge: enBadge,
  });

  return {
    id,
    dateKey,
    titleZh: zhTitle,
    titleOrig: cleanName,
    category: "launch",
    whatItIs: zhWhat,
    businessSignal: zhBiz,
    indieTakeaway: zhTakeaway,
    metricsBadge: zhBadge,
    metricType: "heat",
    tags,
    topics,
    seoSlug,
    translations,
    score,
    isTopPick: score >= 8.5,
    sourcePlatform,
    sourceSublabel,
    sourceUrl: canonUrl,
    publishedAt: new Date().toISOString(),
  };
}

export async function approveAndPublishSubmission(params: {
  d1: D1Executor;
  submissionId: string;
  mode: "approved" | "featured";
  useLlm?: boolean;
  sendEmail?: boolean;
  scoreOverride?: number;
  dateKey?: string;
  env?: Record<string, unknown> | null;
  fetchImpl?: typeof globalThis.fetch;
}): Promise<{
  submission: ProductSubmissionRecord;
  signalId: string;
  seoSlug: string;
  usedLlm: boolean;
  emailSent: boolean;
}> {
  const row = await params.d1.first<ProductSubmissionRecord>(
    `SELECT id, product_name, product_url, tagline, metrics_proof, badge_url,
            contact_email, tier, locale, status, submitter_ip_hash, created_at
     FROM product_submissions
     WHERE id = ?1
     LIMIT 1`,
    [params.submissionId]
  );
  if (!row) {
    throw new Error(`Submission not found: ${params.submissionId}`);
  }

  const dateKey = params.dateKey ?? getShanghaiDateKey();
  const canonUrl =
    canonicalizeUrl(row.product_url) || row.product_url.trim();
  const sourcePlatform = inferSubmissionPlatform(canonUrl);
  const sourceSublabel =
    params.mode === "featured" ? "Featured Launch" : "Community Launch";

  const existingSignal = await params.d1.first<{ id: string }>(
    `SELECT id FROM signal_items WHERE source_url = ?1 LIMIT 1`,
    [canonUrl]
  );

  let record = buildDeterministicSubmissionSignalRecord({
    submission: row,
    mode: params.mode,
    dateKey,
    scoreOverride: params.scoreOverride,
  });
  if (existingSignal?.id && existingSignal.id !== record.id) {
    record = {
      ...record,
      id: existingSignal.id,
      seoSlug: buildSignalSeoSlug({
        id: existingSignal.id,
        enTitle: record.translations?.en?.title,
        titleOrig: record.titleOrig,
        metricsBadge:
          record.translations?.en?.metricsBadge ?? record.metricsBadge,
      }),
    };
  }
  let usedLlm = false;

  if (params.useLlm !== false) {
    const rawSummary = [
      row.tagline,
      row.metrics_proof ? `Metrics / Proof: ${row.metrics_proof}` : "",
      `Official URL: ${canonUrl}`,
    ]
      .filter(Boolean)
      .join(" | ");

    const distilled = await distillRawItem(
      {
        title: `${row.product_name} — ${row.tagline}`,
        summary: rawSummary,
        url: canonUrl,
        sourcePlatform,
        sourceSublabel,
        rawMetric:
          params.mode === "featured" ? "Featured Launch" : "Community Launch",
        publishedAt: new Date().toISOString(),
        launchMeta: { productUrl: canonUrl },
      },
      dateKey,
      0
    );

    if (distilled.usedLlm) {
      usedLlm = true;
      const item = distilled.item;
      const effectiveScore =
        typeof params.scoreOverride === "number" &&
        Number.isFinite(params.scoreOverride)
          ? params.scoreOverride
          : Math.max(
              params.mode === "featured" ? 8.6 : 8.0,
              Number(item.score)
            );
      const mergedTranslations: SignalTranslations = {
        ...(item.translations ?? {}),
        _meta: {
          ...(item.translations?._meta ?? {}),
          productUrl: canonUrl,
        },
      };
      const seoSlug = buildSignalSeoSlug({
        id: record.id,
        enTitle: mergedTranslations.en?.title,
        titleOrig: item.titleOrig,
        metricsBadge:
          mergedTranslations.en?.metricsBadge ?? item.metricsBadge,
      });
      record = {
        id: record.id,
        dateKey,
        titleZh: item.titleZh,
        titleOrig: item.titleOrig,
        category: item.category,
        whatItIs: item.whatItIs,
        businessSignal: item.businessSignal,
        indieTakeaway: item.indieTakeaway,
        metricsBadge: item.metricsBadge,
        metricType: item.metricType,
        tags: item.tags,
        translations: mergedTranslations,
        seoSlug,
        score: effectiveScore,
        isTopPick: effectiveScore >= 8.5,
        sourcePlatform,
        sourceSublabel,
        sourceUrl: canonUrl,
        publishedAt: item.publishedAt,
      };
    }
  }

  const nowIso = new Date().toISOString();
  // Use `"id"` conflict target when updating a pre-existing `source_url` row (whose `id` was already
  // aligned above) so `date_key` and `published_at` advance to `dateKey` and surface on today's board.
  const upsertStmts = buildSignalUpsertStatements(
    record,
    existingSignal?.id ? "id" : "source_url"
  );
  await params.d1.batch([
    {
      sql: `UPDATE product_submissions SET status = ?1 WHERE id = ?2`,
      params: [params.mode, row.id],
    },
    ...upsertStmts,
    ...buildHubStatsRefreshStatements(nowIso),
    {
      sql: `UPDATE daily_stats
            SET selected_count = (SELECT COUNT(*) FROM signal_items WHERE date_key = daily_stats.date_key),
                updated_at = ?1
            WHERE date_key = COALESCE(
              (SELECT date_key FROM daily_stats WHERE date_key = ?2 LIMIT 1),
              (SELECT date_key FROM daily_stats ORDER BY date_key DESC LIMIT 1)
            )`,
      params: [nowIso, dateKey],
    },
  ]);
  await refreshCorpusRuntimeSnapshot(params.d1, { nowIso });

  const persisted = await params.d1.first<{ id: string; seo_slug: string }>(
    `SELECT id, seo_slug FROM signal_items WHERE source_url = ?1 LIMIT 1`,
    [canonUrl]
  );
  const finalId = persisted?.id ?? record.id;
  const finalSlug = persisted?.seo_slug || record.seoSlug || finalId;

  let emailSent = false;
  if (params.sendEmail !== false) {
    const subLocale: Locale = isValidLocale(row.locale) ? row.locale : "en";
    emailSent = await sendSubmissionApprovedEmail({
      to: row.contact_email,
      productName: row.product_name,
      locale: subLocale,
      seoSlug: finalSlug,
      env: params.env,
      fetchImpl: params.fetchImpl,
    });
  }

  return {
    submission: { ...row, status: params.mode },
    signalId: finalId,
    seoSlug: finalSlug,
    usedLlm,
    emailSent,
  };
}

export interface PendingConfirmationRescueResult {
  scanned: number;
  sent: number;
  failed: number;
  dryRun: boolean;
}

export async function rescuePendingNewsletterConfirmations(params: {
  d1: D1Executor;
  limit?: number;
  dryRun?: boolean;
  rateLimitDelayMs?: number;
  dailyConfirmCap?: number;
  env?: Record<string, unknown> | null;
  fetchImpl?: typeof globalThis.fetch;
}): Promise<PendingConfirmationRescueResult> {
  const requestedLimit = Math.min(90, Math.max(1, params.limit ?? 50));
  const dryRun = Boolean(params.dryRun);
  const rateLimitDelayMs = Math.max(0, Math.floor(params.rateLimitDelayMs ?? 550));
  const dailyCap = Math.max(
    1,
    Math.floor(params.dailyConfirmCap ?? MAX_DAILY_CONFIRM_EMAILS)
  );

  const now = new Date();
  const todayUtcStartIso = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  ).toISOString();
  const sentTodayRow = await params.d1.first<{ cnt: number }>(
    `SELECT COUNT(*) AS cnt
     FROM newsletter_subscribers
     WHERE confirm_sent_at IS NOT NULL AND confirm_sent_at >= ?1`,
    [todayUtcStartIso]
  );
  const remainingTodayQuota = Math.max(
    0,
    dailyCap - Number(sentTodayRow?.cnt ?? 0)
  );
  const effectiveLimit = dryRun
    ? requestedLimit
    : Math.min(requestedLimit, remainingTodayQuota);

  if (effectiveLimit === 0) {
    return { scanned: 0, sent: 0, failed: 0, dryRun };
  }

  const pendingRes = await params.d1.query<{
    id: string;
    email: string;
    locale: string;
    cadence?: string | null;
    confirm_token: string | null;
    unsubscribe_token: string;
    created_at: string;
  }>(
    `SELECT id, email, locale, cadence, confirm_token, unsubscribe_token, created_at
     FROM newsletter_subscribers
     WHERE status = 'pending' AND confirm_sent_at IS NULL
     ORDER BY created_at ASC
     LIMIT ?1`,
    [effectiveLimit]
  );

  const rows = pendingRes.results;
  if (rows.length === 0 || dryRun) {
    return { scanned: rows.length, sent: 0, failed: 0, dryRun };
  }

  if (!hasResendConfigured(params.env)) {
    throw new Error(
      "RESEND_API_KEY is not configured (expected key starting with 're_')."
    );
  }

  let sent = 0;
  let failed = 0;

  for (let idx = 0; idx < rows.length; idx += 1) {
    const row = rows[idx]!;
    const locale: Locale = isValidLocale(row.locale) ? row.locale : "en";
    const cadence = normalizeNewsletterCadence(row.cadence, "daily");
    const confirmToken = row.confirm_token || generateRandomHexToken(24);
    const nowIso = new Date().toISOString();

    // Persist confirm_token & confirm_sent_at BEFORE calling Resend so an emailed link
    // never references an unpersisted token if D1 transiently errors post-send.
    const claimRes = await params.d1.run(
      `UPDATE newsletter_subscribers
       SET confirm_token = ?1,
           confirm_sent_at = ?2,
           updated_at = ?2
       WHERE id = ?3 AND status = 'pending' AND confirm_sent_at IS NULL`,
      [confirmToken, nowIso, row.id]
    );
    if ((claimRes.meta?.changes ?? 1) === 0) {
      continue;
    }

    const ok = await sendConfirmationEmail({
      email: row.email,
      locale,
      cadence,
      confirmToken,
      unsubscribeToken: row.unsubscribe_token,
      env: params.env,
      fetchImpl: params.fetchImpl,
    });

    if (ok) {
      sent += 1;
    } else {
      await params.d1
        .run(
          `UPDATE newsletter_subscribers
           SET confirm_sent_at = NULL
           WHERE id = ?1 AND status = 'pending' AND confirm_token = ?2`,
          [row.id, confirmToken]
        )
        .catch(() => {});
      failed += 1;
    }

    if (idx + 1 < rows.length && rateLimitDelayMs > 0) {
      await new Promise((r) => setTimeout(r, rateLimitDelayMs));
    }
  }

  return { scanned: rows.length, sent, failed, dryRun: false };
}
