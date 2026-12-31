import type { TargetedSubmitEvent } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { UiIcon } from "./SignalCardIcons";
import type { Locale } from "@/i18n/config";
import type { SubmitFormCopy } from "@/i18n/static-docs";
import { trackRadarEvent } from "@/lib/analytics";
import { copyTextToClipboard } from "@/lib/clipboard";
import {
  type BadgeThemeVariant,
  buildFeaturedBadgeSnippets,
} from "@/lib/submissions";
import { cn } from "@/lib/utils";
import {
  isLocalhostTurnstileRuntime,
  normalizeTurnstileSiteKey,
  resolveTurnstileSubmitDecision,
  shouldAllowTokenlessFallbackPost,
  TurnstileField,
  type TurnstileStatus,
} from "./TurnstileField";

export interface SubmitProductFormProps {
  locale: Locale;
  copy: SubmitFormCopy;
  turnstileSiteKey?: string;
  siteUrl?: string;
}

export function SubmitProductForm({
  locale,
  copy,
  turnstileSiteKey: rawSiteKey,
  siteUrl = "https://radar.aibuildon.com",
}: SubmitProductFormProps) {
  const turnstileSiteKey = normalizeTurnstileSiteKey(rawSiteKey);

  const [productName, setProductName] = useState("");
  const [productUrl, setProductUrl] = useState("");
  const [tagline, setTagline] = useState("");
  const [metricsProof, setMetricsProof] = useState("");
  const [badgeUrl, setBadgeUrl] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [subscribeWeekly, setSubscribeWeekly] = useState(false);
  const [honeypot, setHoneypot] = useState("");
  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileResetNonce, setTurnstileResetNonce] = useState(0);
  const [turnstileStatus, setTurnstileStatus] = useState<TurnstileStatus>(
    turnstileSiteKey ? "verifying" : "idle"
  );
  const [turnstileHighlight, setTurnstileHighlight] = useState(false);
  const turnstileStatusRef = useRef<TurnstileStatus>(turnstileStatus);
  turnstileStatusRef.current = turnstileStatus;
  const turnstileBoxRef = useRef<HTMLDivElement>(null);
  const tokenWaiterRef = useRef<((tok: string) => void) | null>(null);

  useEffect(() => {
    return () => {
      if (tokenWaiterRef.current) {
        const resolve = tokenWaiterRef.current;
        tokenWaiterRef.current = null;
        resolve("");
      }
    };
  }, []);

  const cancelPendingTokenWaiter = () => {
    if (tokenWaiterRef.current) {
      const resolve = tokenWaiterRef.current;
      tokenWaiterRef.current = null;
      resolve("");
    }
  };

  const handleTurnstileTokenChange = (tok: string) => {
    setTurnstileToken(tok);
    if (tok) {
      setTurnstileHighlight(false);
      setErrorMsg((prev) => (prev === copy.errTurnstile ? null : prev));
      if (tokenWaiterRef.current) {
        const resolve = tokenWaiterRef.current;
        tokenWaiterRef.current = null;
        resolve(tok);
      }
    }
  };

  const handleTurnstileStatusChange = (nextStatus: TurnstileStatus) => {
    turnstileStatusRef.current = nextStatus;
    setTurnstileStatus(nextStatus);
    if (nextStatus === "verified") {
      setTurnstileHighlight(false);
    } else if (
      nextStatus === "interactive" ||
      nextStatus === "error" ||
      nextStatus === "timeout"
    ) {
      // Stop any active submit spinner immediately so the user sees the checkbox/retry prompt
      cancelPendingTokenWaiter();
    }
  };

  const handleTurnstileLoadError = () => {
    cancelPendingTokenWaiter();
  };

  const focusTurnstileBox = () => {
    setTurnstileHighlight(true);
    try {
      turnstileBoxRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    } catch {
      // ignore in non-DOM test environments
    }
  };

  const triggerTurnstileReset = () => {
    setTurnstileToken("");
    turnstileStatusRef.current = "verifying";
    setTurnstileStatus("verifying");
    setTurnstileResetNonce((n) => n + 1);
  };

  const [badgeTheme, setBadgeTheme] = useState<BadgeThemeVariant>("dark");
  const [badgeFormat, setBadgeFormat] = useState<"html" | "markdown">("html");
  const [badgeCopied, setBadgeCopied] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [submittedFastTrack, setSubmittedFastTrack] = useState(false);
  const [submittedNewsletterStatus, setSubmittedNewsletterStatus] = useState<
    "confirmation_required" | "pending_mailer" | "skipped" | "error" | null
  >(null);
  const [submittedProductName, setSubmittedProductName] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const badgeSnippets = useMemo(
    () =>
      buildFeaturedBadgeSnippets({
        siteUrl,
        locale,
        theme: badgeTheme,
        productName: submittedProductName || productName,
      }),
    [siteUrl, locale, badgeTheme, submittedProductName, productName]
  );

  const activeSnippet =
    badgeFormat === "html" ? badgeSnippets.html : badgeSnippets.markdown;

  const handleCopyBadge = async (placement: "form" | "success") => {
    const ok = await copyTextToClipboard(activeSnippet);
    if (ok) {
      setBadgeCopied(true);
      setTimeout(() => setBadgeCopied(false), 2000);
      trackRadarEvent("submit_badge_copy", {
        locale,
        format: badgeFormat,
        theme: badgeTheme,
        placement,
      });
    }
  };

  const resetForm = () => {
    setProductName("");
    setProductUrl("");
    setTagline("");
    setMetricsProof("");
    setBadgeUrl("");
    setContactEmail("");
    setSubscribeWeekly(false);
    setHoneypot("");
    setTurnstileHighlight(false);
    triggerTurnstileReset();
    setErrorMsg(null);
    setSubmitted(false);
    setSubmittedFastTrack(false);
    setSubmittedNewsletterStatus(null);
    setSubmittedProductName("");
  };

  const handleSubmit = async (e: TargetedSubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg(null);

    const trimmedName = productName.trim();
    const trimmedUrl = productUrl.trim();
    const trimmedTagline = tagline.trim();
    const trimmedEmail = contactEmail.trim();
    const trimmedBadgeUrl = badgeUrl.trim();

    if (trimmedName.length < 2 || trimmedName.length > 120) {
      setErrorMsg(copy.errName);
      return;
    }
    if (!/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(trimmedUrl)) {
      setErrorMsg(copy.errUrl);
      return;
    }
    if (trimmedTagline.length < 8 || trimmedTagline.length > 280) {
      setErrorMsg(copy.errTagline);
      return;
    }
    if (
      trimmedBadgeUrl &&
      !/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(trimmedBadgeUrl)
    ) {
      setErrorMsg(copy.errBadgeUrl);
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmedEmail)) {
      setErrorMsg(copy.errEmail);
      return;
    }

    const allowLocalBypass = isLocalhostTurnstileRuntime();
    const hasSiteKey = Boolean(turnstileSiteKey);
    const submitDecision = resolveTurnstileSubmitDecision({
      hasSiteKey,
      token: turnstileToken,
      status: turnstileStatusRef.current,
      allowLocalhostBypass: allowLocalBypass,
    });

    if (submitDecision === "prompt_interactive") {
      setErrorMsg(copy.errTurnstile);
      focusTurnstileBox();
      return;
    }

    setSubmitting(true);
    let effectiveToken = turnstileToken;
    let waiterTimedOut = false;
    if (
      submitDecision === "wait_for_token" ||
      submitDecision === "reset_and_retry"
    ) {
      if (submitDecision === "reset_and_retry") {
        triggerTurnstileReset();
      }
      effectiveToken = await new Promise<string>((resolve) => {
        const timer = setTimeout(() => {
          if (tokenWaiterRef.current) {
            waiterTimedOut = true;
            tokenWaiterRef.current = null;
            resolve("");
          }
        }, 10_000);
        tokenWaiterRef.current = (tok: string) => {
          clearTimeout(timer);
          resolve(tok);
        };
      });
    }

    if (
      !effectiveToken &&
      !shouldAllowTokenlessFallbackPost({
        hasSiteKey,
        allowLocalhostBypass: allowLocalBypass,
      })
    ) {
      setSubmitting(false);
      if (waiterTimedOut && turnstileStatusRef.current === "verifying") {
        turnstileStatusRef.current = "timeout";
        setTurnstileStatus("timeout");
      }
      setErrorMsg(copy.errTurnstile);
      focusTurnstileBox();
      return;
    }

    let shouldResetTurnstile = Boolean(effectiveToken);
    try {
      const res = await fetch("/api/submissions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productName: trimmedName,
          productUrl: trimmedUrl,
          tagline: trimmedTagline,
          metricsProof: metricsProof.trim(),
          ...(trimmedBadgeUrl ? { badgeUrl: trimmedBadgeUrl } : {}),
          contactEmail: trimmedEmail,
          ...(subscribeWeekly ? { subscribeWeekly: true } : {}),
          locale,
          website: honeypot,
          ...(effectiveToken ? { turnstileToken: effectiveToken } : {}),
        }),
      });

      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        code?: string;
        fastTrack?: boolean;
        newsletterStatus?:
          | "confirmation_required"
          | "pending_mailer"
          | "skipped"
          | "error";
      } | null;

      if (res.ok && data?.ok) {
        shouldResetTurnstile = false;
        const fastTrack = Boolean(data.fastTrack || trimmedBadgeUrl);
        const nlStatus = data.newsletterStatus ?? "skipped";
        trackRadarEvent("product_submission", {
          locale,
          tier: fastTrack ? "badge_fast_track" : "free",
          newsletter_opt_in: subscribeWeekly,
          newsletter_status: nlStatus,
        });
        setSubmittedFastTrack(fastTrack);
        setSubmittedNewsletterStatus(nlStatus);
        setSubmittedProductName(trimmedName);
        setSubmitted(true);
        return;
      }

      if (
        data?.code === "TURNSTILE_REQUIRED" ||
        data?.code === "TURNSTILE_FAILED"
      ) {
        shouldResetTurnstile = turnstileStatusRef.current !== "interactive";
        focusTurnstileBox();
      }

      switch (data?.code) {
        case "INVALID_PRODUCT_NAME":
          setErrorMsg(copy.errName);
          break;
        case "INVALID_PRODUCT_URL":
          setErrorMsg(copy.errUrl);
          break;
        case "INVALID_TAGLINE":
          setErrorMsg(copy.errTagline);
          break;
        case "INVALID_BADGE_URL":
          setErrorMsg(copy.errBadgeUrl);
          break;
        case "INVALID_EMAIL":
          setErrorMsg(copy.errEmail);
          break;
        case "RATE_LIMITED":
          setErrorMsg(copy.errRateLimited);
          break;
        case "TURNSTILE_REQUIRED":
        case "TURNSTILE_FAILED":
          setErrorMsg(copy.errTurnstile);
          break;
        case "DB_NOT_CONFIGURED":
          setErrorMsg(copy.errLocalDemo);
          break;
        default:
          setErrorMsg(copy.errGeneric);
          break;
      }
    } catch {
      setErrorMsg(copy.errGeneric);
    } finally {
      setSubmitting(false);
      if (shouldResetTurnstile) {
        triggerTurnstileReset();
      }
    }
  };

  const renderBadgeWidget = (placement: "form" | "success") => (
    <div className="rounded-xl border border-emerald-200/90 bg-gradient-to-br from-emerald-50/75 via-white to-white p-3.5 dark:border-emerald-500/30 dark:from-emerald-950/25 dark:via-slate-900/70 dark:to-slate-900/70">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100/90 px-2 py-0.5 text-[10px] font-bold tracking-wide text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300">
          <UiIcon name="sparkles" class="h-3 w-3" />
          <span>{copy.badgeBoxBadge}</span>
        </span>
        <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5 text-[10.5px] font-semibold dark:border-slate-700 dark:bg-slate-900">
          <button
            type="button"
            onClick={() => setBadgeTheme("dark")}
            className={cn(
              "rounded px-2 py-0.5 transition-colors cursor-pointer",
              badgeTheme === "dark"
                ? "bg-slate-900 text-white dark:bg-slate-700"
                : "text-slate-500 hover:text-slate-800 dark:text-slate-400"
            )}
          >
            {copy.badgeThemeDark}
          </button>
          <button
            type="button"
            onClick={() => setBadgeTheme("light")}
            className={cn(
              "rounded px-2 py-0.5 transition-colors cursor-pointer",
              badgeTheme === "light"
                ? "bg-slate-900 text-white dark:bg-slate-700"
                : "text-slate-500 hover:text-slate-800 dark:text-slate-400"
            )}
          >
            {copy.badgeThemeLight}
          </button>
        </div>
      </div>

      {placement === "form" ? (
        <>
          <h3 className="mt-2 text-xs font-bold text-slate-900 dark:text-white">
            {copy.badgeBoxTitle}
          </h3>
          <p className="mt-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
            {copy.badgeBoxDesc}
          </p>
        </>
      ) : (
        <p className="mt-2 text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
          {copy.successBadgePrompt}
        </p>
      )}

      <div className="mt-2.5 flex items-center justify-center rounded-lg border border-slate-200/80 bg-slate-100/70 px-3 py-3 dark:border-slate-800 dark:bg-slate-950/60">
        <img
          src={`/badges/featured-${badgeTheme}.svg`}
          alt="Featured on AI Founder Radar"
          width={220}
          height={48}
          loading="lazy"
          className="h-12 w-[220px]"
        />
      </div>

      <div className="mt-2.5 flex items-center justify-between gap-2">
        <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5 text-[10.5px] font-semibold dark:border-slate-700 dark:bg-slate-900">
          <button
            type="button"
            onClick={() => setBadgeFormat("html")}
            className={cn(
              "rounded px-2 py-0.5 transition-colors cursor-pointer",
              badgeFormat === "html"
                ? "bg-blue-600 text-white"
                : "text-slate-500 hover:text-slate-800 dark:text-slate-400"
            )}
          >
            {copy.badgeTabHtml}
          </button>
          <button
            type="button"
            onClick={() => setBadgeFormat("markdown")}
            className={cn(
              "rounded px-2 py-0.5 transition-colors cursor-pointer",
              badgeFormat === "markdown"
                ? "bg-blue-600 text-white"
                : "text-slate-500 hover:text-slate-800 dark:text-slate-400"
            )}
          >
            {copy.badgeTabMarkdown}
          </button>
        </div>

        <button
          type="button"
          data-copy-badge-btn="true"
          onClick={() => handleCopyBadge(placement)}
          className="inline-flex h-7 items-center gap-1 rounded-md bg-slate-900 px-2.5 text-[11px] font-semibold text-white transition-colors hover:bg-emerald-600 cursor-pointer dark:bg-emerald-600 dark:hover:bg-emerald-500"
        >
          {badgeCopied ? (
            <>
              <UiIcon name="check" class="h-3 w-3" />
              <span>{copy.badgeCopiedBtn}</span>
            </>
          ) : (
            <>
              <UiIcon name="copy" class="h-3 w-3" />
              <span>{copy.badgeCopyBtn}</span>
            </>
          )}
        </button>
      </div>

      <pre className="mt-2 overflow-x-auto rounded-lg border border-slate-200/80 bg-slate-950 p-2 font-mono text-[10.5px] leading-relaxed text-emerald-300 dark:border-slate-800">
        <code>{activeSnippet}</code>
      </pre>
    </div>
  );

  if (submitted) {
    const shareText =
      locale === "zh"
        ? `刚把 ${submittedProductName} 提交到 AI Founder Radar（全球 Micro-SaaS 真实营收与新品雷达）！🚀 ${badgeSnippets.targetUrl}`
        : locale === "zh-TW"
          ? `剛把 ${submittedProductName} 提交到 AI Founder Radar（全球 Micro-SaaS 真實營收與新品雷達）！🚀 ${badgeSnippets.targetUrl}`
          : locale === "ja"
            ? `${submittedProductName} を AI Founder Radar に掲載申請しました！🚀 ${badgeSnippets.targetUrl}`
            : `Just submitted ${submittedProductName} to AI Founder Radar — tracking verified Micro-SaaS MRR & solo launches! 🚀 ${badgeSnippets.targetUrl}`;
    const xIntentUrl = `https://x.com/intent/tweet?text=${encodeURIComponent(shareText)}`;

    return (
      <div className="space-y-4 rounded-xl border border-emerald-200 bg-emerald-50/70 p-6 dark:border-emerald-500/30 dark:bg-emerald-950/25">
        <div className="text-center">
          <UiIcon name="check-circle" class="mx-auto h-8 w-8 text-emerald-600 dark:text-emerald-400" />
          <h3 className="mt-3 text-base font-bold text-slate-900 dark:text-white">
            {copy.successTitle}
          </h3>
          {submittedFastTrack && (
            <span className="mt-2 inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2.5 py-0.5 text-[11px] font-bold text-white">
              <UiIcon name="sparkles" class="h-3 w-3" />
              <span>{copy.successFastTrackTag}</span>
            </span>
          )}
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            {copy.successDesc}
          </p>
          {(submittedNewsletterStatus === "confirmation_required" ||
            submittedNewsletterStatus === "pending_mailer") && (
            <p className="mt-2.5 rounded-lg border border-blue-200/80 bg-blue-50/90 px-3 py-2 text-xs font-medium text-blue-800 dark:border-blue-500/35 dark:bg-blue-950/45 dark:text-blue-200">
              {submittedNewsletterStatus === "confirmation_required"
                ? copy.successNewsletterConfirm
                : copy.successNewsletterWaitlist}
            </p>
          )}
        </div>

        {!submittedFastTrack && renderBadgeWidget("success")}

        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          <a
            href={xIntentUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-600 dark:bg-blue-600 dark:hover:bg-blue-500"
          >
            <span>{copy.successShareXCta}</span>
            <UiIcon name="external-link" class="h-3.5 w-3.5" />
          </a>
          <button
            type="button"
            onClick={resetForm}
            className="inline-flex h-9 items-center rounded-lg border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 transition-colors hover:border-blue-300 hover:text-blue-600 cursor-pointer dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            {copy.submitAnotherBtn}
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3.5" noValidate>
      {/* Hidden honeypot anti-bot field */}
      <input
        type="text"
        name="website"
        value={honeypot}
        onInput={(e) => setHoneypot(e.currentTarget.value)}
        tabIndex={-1}
        autoComplete="off"
        aria-hidden="true"
        className="hidden"
      />

      <div>
        <label
          htmlFor="submit-product-name"
          className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200"
        >
          {copy.productNameLabel}
        </label>
        <input
          id="submit-product-name"
          name="productName"
          type="text"
          required
          maxLength={120}
          value={productName}
          onInput={(e) => setProductName(e.currentTarget.value)}
          placeholder={copy.productNamePlaceholder}
          className="block h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
        />
      </div>

      <div>
        <label
          htmlFor="submit-product-url"
          className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200"
        >
          {copy.productUrlLabel}
        </label>
        <input
          id="submit-product-url"
          name="productUrl"
          type="url"
          required
          maxLength={500}
          value={productUrl}
          onInput={(e) => setProductUrl(e.currentTarget.value)}
          placeholder={copy.productUrlPlaceholder}
          className="block h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
        />
      </div>

      <div>
        <label
          htmlFor="submit-tagline"
          className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200"
        >
          {copy.taglineLabel}
        </label>
        <textarea
          id="submit-tagline"
          name="tagline"
          rows={3}
          required
          maxLength={280}
          value={tagline}
          onInput={(e) => setTagline(e.currentTarget.value)}
          placeholder={copy.taglinePlaceholder}
          className="block w-full rounded-lg border border-slate-200 bg-white p-3 text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
        />
      </div>

      <div>
        <label
          htmlFor="submit-metrics-proof"
          className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200"
        >
          {copy.metricsProofLabel}
        </label>
        <input
          id="submit-metrics-proof"
          name="metricsProof"
          type="text"
          maxLength={400}
          value={metricsProof}
          onInput={(e) => setMetricsProof(e.currentTarget.value)}
          placeholder={copy.metricsProofPlaceholder}
          className="block h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
        />
      </div>

      {/* Badge Backlink Fast-Track Exchange */}
      {renderBadgeWidget("form")}

      <div>
        <label
          htmlFor="submit-badge-url"
          className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200"
        >
          {copy.badgeUrlLabel}
        </label>
        <input
          id="submit-badge-url"
          name="badgeUrl"
          type="url"
          maxLength={500}
          value={badgeUrl}
          onInput={(e) => setBadgeUrl(e.currentTarget.value)}
          placeholder={copy.badgeUrlPlaceholder}
          className="block h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
        />
        <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
          {copy.badgeUrlHint}
        </p>
      </div>

      <div>
        <label
          htmlFor="submit-contact-email"
          className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200"
        >
          {copy.contactEmailLabel}
        </label>
        <input
          id="submit-contact-email"
          name="contactEmail"
          type="email"
          required
          maxLength={254}
          value={contactEmail}
          onInput={(e) => setContactEmail(e.currentTarget.value)}
          placeholder={copy.contactEmailPlaceholder}
          className="block h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
        />
      </div>

      {/* Optional Weekly Verified MRR Report Double Opt-in */}
      <label
        htmlFor="submit-subscribe-weekly"
        className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-blue-200/80 bg-blue-50/55 px-3 py-2.5 transition-colors hover:border-blue-300 dark:border-blue-500/30 dark:bg-blue-950/20 dark:hover:border-blue-500/50"
      >
        <input
          id="submit-subscribe-weekly"
          name="subscribeWeekly"
          type="checkbox"
          checked={subscribeWeekly}
          onChange={(e) => setSubscribeWeekly(e.currentTarget.checked)}
          className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer dark:border-slate-600 dark:bg-slate-900"
        />
        <span className="min-w-0">
          <span className="block text-xs font-semibold text-slate-800 dark:text-slate-100">
            {copy.subscribeWeeklyLabel}
          </span>
          <span className="mt-0.5 block text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
            {copy.subscribeWeeklyHint}
          </span>
        </span>
      </label>

      {turnstileSiteKey && (
        <div
          ref={turnstileBoxRef}
          className={cn(
            "rounded-lg transition-colors",
            turnstileHighlight || turnstileStatus === "interactive"
              ? "border border-amber-300/90 bg-amber-50/60 p-2.5 dark:border-amber-500/40 dark:bg-amber-950/20"
              : ""
          )}
        >
          {(turnstileStatus === "interactive" || turnstileHighlight) && (
            <p className="mb-1 text-[11px] font-medium text-amber-800 dark:text-amber-300">
              {copy.turnstileInteractiveHint}
            </p>
          )}
          <TurnstileField
            siteKey={turnstileSiteKey}
            action="product_submit"
            appearance="always"
            resetNonce={turnstileResetNonce}
            onTokenChange={handleTurnstileTokenChange}
            onStatusChange={handleTurnstileStatusChange}
            onLoadError={handleTurnstileLoadError}
          />
          {(turnstileStatus === "error" || turnstileStatus === "timeout") && (
            <button
              type="button"
              onClick={triggerTurnstileReset}
              className="mt-1.5 inline-flex items-center text-[11px] font-semibold text-blue-600 underline underline-offset-2 hover:text-blue-700 cursor-pointer dark:text-blue-400"
            >
              {copy.turnstileRetryBtn}
            </button>
          )}
        </div>
      )}

      {errorMsg && (
        <p
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 dark:border-rose-500/30 dark:bg-rose-950/30 dark:text-rose-300"
        >
          {errorMsg}
        </p>
      )}

      <button
        type="submit"
        disabled={submitting}
        className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-600 disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer dark:bg-blue-600 dark:hover:bg-blue-500"
      >
        {submitting ? (
          <>
            <UiIcon name="loader" class="h-3.5 w-3.5 animate-spin" />
            <span>{copy.submittingBtn}</span>
          </>
        ) : (
          <>
            <UiIcon name="send" class="h-3.5 w-3.5" />
            <span>{copy.submitBtn}</span>
          </>
        )}
      </button>

      <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
        {copy.privacyNote}
      </p>
    </form>
  );
}
