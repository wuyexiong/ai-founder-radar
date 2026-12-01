import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import React from "react";
import { StaticDocShell } from "@/components/static-doc-shell";
import { isValidLocale, LOCALES } from "@/i18n/config";
import { getPrivacyDocCopy } from "@/i18n/static-docs";
import { buildStaticDocJsonLd, buildStaticDocMetadata } from "@/lib/seo";

export const revalidate = 2592000;
export const dynamicParams = false;

export function generateStaticParams() {
  return LOCALES.map((locale) => ({ locale }));
}

interface PrivacyPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: PrivacyPageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!isValidLocale(locale)) return {};
  const copy = getPrivacyDocCopy(locale);

  return buildStaticDocMetadata({
    locale,
    page: "privacy",
    title: copy.seoTitle,
    description: copy.description,
    breadcrumbLabel: copy.breadcrumbLabel,
  });
}

export default async function PrivacyPage({ params }: PrivacyPageProps) {
  const { locale } = await params;
  if (!isValidLocale(locale)) {
    notFound();
  }

  const copy = getPrivacyDocCopy(locale);
  const jsonLd = buildStaticDocJsonLd({
    locale,
    page: "privacy",
    title: copy.seoTitle,
    description: copy.description,
    breadcrumbLabel: copy.breadcrumbLabel,
  });

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c"),
        }}
      />
      <StaticDocShell
        locale={locale}
        page="privacy"
        breadcrumbLabel={copy.breadcrumbLabel}
      >
        <article className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-2xs sm:p-8 dark:border-slate-800 dark:bg-[#111827]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
              {copy.eyebrow}
            </p>
            <span className="rounded bg-slate-100 px-2.5 py-0.5 font-mono text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              {copy.lastUpdatedLabel}
            </span>
          </div>

          <h1 className="mt-2 text-2xl font-bold leading-snug tracking-tight text-slate-900 sm:text-3xl dark:text-white">
            {copy.h1}
          </h1>
          <p className="mt-3.5 text-[15px] leading-relaxed text-slate-600 dark:text-slate-300">
            {copy.lead}
          </p>

          <div className="mt-7 space-y-6 border-t border-slate-100 pt-6 dark:border-slate-800">
            {copy.sections.map((section) => (
              <section key={section.title} className="space-y-2.5">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  {section.title}
                </h2>
                {section.paragraphs.map((p, idx) => (
                  <p
                    key={idx}
                    className="text-sm leading-relaxed text-slate-600 dark:text-slate-300"
                  >
                    {p}
                  </p>
                ))}
                {section.bullets && section.bullets.length > 0 && (
                  <ul className="mt-2 list-disc space-y-1.5 pl-5 text-[13.5px] leading-relaxed text-slate-700 dark:text-slate-200">
                    {section.bullets.map((bullet, bIdx) => (
                      <li key={bIdx}>{bullet}</li>
                    ))}
                  </ul>
                )}
              </section>
            ))}
          </div>

          <div className="mt-8 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-6 dark:border-slate-800">
            <Link
              href={`/${locale}/about`}
              prefetch={false}
              className="inline-flex h-9 items-center rounded-lg border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 transition-colors hover:border-blue-300 hover:text-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              {copy.aboutCta}
            </Link>
            <Link
              href={`/${locale}`}
              prefetch={false}
              className="inline-flex h-9 items-center rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-600 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              {copy.exploreCta}
            </Link>
          </div>
        </article>
      </StaticDocShell>
    </>
  );
}
