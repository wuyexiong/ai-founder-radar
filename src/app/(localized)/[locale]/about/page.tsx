import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import React from "react";
import { StaticDocShell } from "@/components/static-doc-shell";
import { isValidLocale, LOCALES } from "@/i18n/config";
import { getAboutDocCopy } from "@/i18n/static-docs";
import { buildStaticDocJsonLd, buildStaticDocMetadata } from "@/lib/seo";

export const revalidate = 2592000;
export const dynamicParams = false;

export function generateStaticParams() {
  return LOCALES.map((locale) => ({ locale }));
}

interface AboutPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: AboutPageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!isValidLocale(locale)) return {};
  const copy = getAboutDocCopy(locale);

  return buildStaticDocMetadata({
    locale,
    page: "about",
    title: copy.seoTitle,
    description: copy.description,
    breadcrumbLabel: copy.breadcrumbLabel,
  });
}

export default async function AboutPage({ params }: AboutPageProps) {
  const { locale } = await params;
  if (!isValidLocale(locale)) {
    notFound();
  }

  const copy = getAboutDocCopy(locale);
  const jsonLd = buildStaticDocJsonLd({
    locale,
    page: "about",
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
        page="about"
        breadcrumbLabel={copy.breadcrumbLabel}
      >
        <article className="space-y-6">
          <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-2xs sm:p-8 dark:border-slate-800 dark:bg-[#111827]">
            <p className="text-xs font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
              {copy.eyebrow}
            </p>
            <h1 className="mt-2 text-2xl font-bold leading-snug tracking-tight text-slate-900 sm:text-3xl dark:text-white">
              {copy.h1}
            </h1>
            <p className="mt-3.5 text-[15px] leading-relaxed text-slate-600 dark:text-slate-300">
              {copy.lead}
            </p>

            <h2 className="mt-7 mb-3.5 text-base font-bold text-slate-900 dark:text-white">
              {copy.pillarsHeading}
            </h2>
            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
              {copy.pillars.map((pillar) => (
                <div
                  key={pillar.title}
                  className="rounded-xl border border-slate-200/80 bg-slate-50/85 p-4 dark:border-slate-800 dark:bg-slate-900/60"
                >
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {pillar.title}
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                    {pillar.body}
                  </p>
                </div>
              ))}
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-2xs sm:p-8 dark:border-slate-800 dark:bg-[#111827]">
            <h2 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">
              {copy.sourcesHeading}
            </h2>
            <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300">
              {copy.sourcesIntro}
            </p>

            <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200/85 dark:border-slate-800">
              <table className="w-full min-w-[540px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200/85 bg-slate-50/90 text-[11px] font-semibold text-slate-500 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-400">
                    <th scope="col" className="px-3.5 py-2.5 whitespace-nowrap">
                      {copy.sourcesCols.platform}
                    </th>
                    <th scope="col" className="px-3.5 py-2.5 whitespace-nowrap">
                      {copy.sourcesCols.signalType}
                    </th>
                    <th scope="col" className="px-3.5 py-2.5">
                      {copy.sourcesCols.focus}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white dark:divide-slate-800/70 dark:bg-[#111827]">
                  {copy.sources.map((src) => (
                    <tr key={src.name}>
                      <td className="px-3.5 py-2.5 font-semibold whitespace-nowrap text-slate-900 dark:text-slate-100">
                        {src.name}
                      </td>
                      <td className="px-3.5 py-2.5 whitespace-nowrap">
                        <span className="rounded bg-slate-100 px-2 py-0.5 font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                          {src.signalType}
                        </span>
                      </td>
                      <td className="px-3.5 py-2.5 leading-relaxed text-slate-600 dark:text-slate-300">
                        {src.commercialFocus}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-2xs sm:p-8 dark:border-slate-800 dark:bg-[#111827]">
            <h2 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">
              {copy.scoringHeading}
            </h2>
            <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300">
              {copy.scoringIntro}
            </p>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {copy.scoringTiers.map((tier) => (
                <div
                  key={tier.range}
                  className="rounded-xl border border-slate-200/80 bg-slate-50/75 p-4 dark:border-slate-800 dark:bg-slate-900/55"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-slate-900 px-2 py-0.5 font-mono text-xs font-bold text-white tabular-nums dark:bg-blue-600">
                      {tier.range}
                    </span>
                    <span className="text-sm font-semibold text-slate-900 dark:text-white">
                      {tier.label}
                    </span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                    {tier.rule}
                  </p>
                </div>
              ))}
            </div>

            <div className="mt-6 border-t border-slate-100 pt-5 dark:border-slate-800">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {copy.openSourceHeading}
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                {copy.openSourceBody}
              </p>

              <div className="mt-5 flex flex-wrap items-center gap-3">
                <Link
                  href={`/${locale}`}
                  prefetch={false}
                  className="inline-flex h-9 items-center rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-600 dark:bg-blue-600 dark:hover:bg-blue-500"
                >
                  {copy.exploreCta}
                </Link>
                <Link
                  href={`/${locale}/privacy`}
                  prefetch={false}
                  className="inline-flex h-9 items-center rounded-lg border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 transition-colors hover:border-blue-300 hover:text-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  {copy.privacyCta}
                </Link>
              </div>
            </div>
          </section>
        </article>
      </StaticDocShell>
    </>
  );
}
