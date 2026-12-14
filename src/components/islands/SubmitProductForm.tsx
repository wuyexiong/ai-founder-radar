import type { TargetedSubmitEvent } from "preact";
import { useState } from "preact/hooks";
import { CheckCircle2, Loader2, Send } from "lucide-preact";
import type { Locale } from "@/i18n/config";
import type { SubmitFormCopy } from "@/i18n/static-docs";
import { trackRadarEvent } from "@/lib/analytics";
import { normalizeTurnstileSiteKey, TurnstileField } from "./TurnstileField";

export interface SubmitProductFormProps {
  locale: Locale;
  copy: SubmitFormCopy;
  turnstileSiteKey?: string;
}

export function SubmitProductForm({
  locale,
  copy,
  turnstileSiteKey: rawSiteKey,
}: SubmitProductFormProps) {
  const turnstileSiteKey = normalizeTurnstileSiteKey(rawSiteKey);

  const [productName, setProductName] = useState("");
  const [productUrl, setProductUrl] = useState("");
  const [tagline, setTagline] = useState("");
  const [metricsProof, setMetricsProof] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [honeypot, setHoneypot] = useState("");
  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileResetNonce, setTurnstileResetNonce] = useState(0);

  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const resetForm = () => {
    setProductName("");
    setProductUrl("");
    setTagline("");
    setMetricsProof("");
    setContactEmail("");
    setHoneypot("");
    setTurnstileToken("");
    setTurnstileResetNonce((n) => n + 1);
    setErrorMsg(null);
    setSubmitted(false);
  };

  const handleSubmit = async (e: TargetedSubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg(null);

    const trimmedName = productName.trim();
    const trimmedUrl = productUrl.trim();
    const trimmedTagline = tagline.trim();
    const trimmedEmail = contactEmail.trim();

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
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmedEmail)) {
      setErrorMsg(copy.errEmail);
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/submissions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productName: trimmedName,
          productUrl: trimmedUrl,
          tagline: trimmedTagline,
          metricsProof: metricsProof.trim(),
          contactEmail: trimmedEmail,
          locale,
          website: honeypot,
          ...(turnstileToken ? { turnstileToken } : {}),
        }),
      });

      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        code?: string;
      } | null;

      if (res.ok && data?.ok) {
        trackRadarEvent("product_submission", { locale, tier: "free" });
        setSubmitted(true);
        return;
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
      setTurnstileToken("");
      setTurnstileResetNonce((n) => n + 1);
    }
  };

  if (submitted) {
    return (
      <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-6 text-center dark:border-emerald-500/30 dark:bg-emerald-950/25">
        <CheckCircle2 class="mx-auto h-8 w-8 text-emerald-600 dark:text-emerald-400" />
        <h3 className="mt-3 text-base font-bold text-slate-900 dark:text-white">
          {copy.successTitle}
        </h3>
        <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
          {copy.successDesc}
        </p>
        <button
          type="button"
          onClick={resetForm}
          className="mt-4 inline-flex h-9 items-center rounded-lg border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 transition-colors hover:border-blue-300 hover:text-blue-600 cursor-pointer dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
        >
          {copy.submitAnotherBtn}
        </button>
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

      {turnstileSiteKey && (
        <TurnstileField
          siteKey={turnstileSiteKey}
          action="product_submit"
          resetNonce={turnstileResetNonce}
          onTokenChange={setTurnstileToken}
        />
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
            <Loader2 class="h-3.5 w-3.5 animate-spin" />
            <span>{copy.submittingBtn}</span>
          </>
        ) : (
          <>
            <Send class="h-3.5 w-3.5" />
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
