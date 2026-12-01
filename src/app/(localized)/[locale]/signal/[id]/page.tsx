import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import React from "react";
import { SignalDetailView } from "@/components/signal-detail-view";
import { isValidLocale, LOCALES } from "@/i18n/config";
import {
  buildSignalDetailJsonLd,
  buildSignalDetailMetadata,
} from "@/lib/seo";
import {
  getIndexableSignalEntries,
  getSignalDetailPayload,
  STATIC_PREBUILD_SIGNALS_LIMIT,
  trimSignalDetailPayloadForClient,
} from "@/lib/signals-repo";
import { buildSignalSeoSlug, extractCanonicalSignalId } from "@/lib/utils";

export const revalidate = 2592000; // 单条信号详情页 30 天长效静态 ISR 缓存（归档内容固定，避免重复消耗 Vercel ISR Writes）
export const dynamicParams = true;

export async function generateStaticParams() {
  const entries = await getIndexableSignalEntries(STATIC_PREBUILD_SIGNALS_LIMIT);
  const params: Array<{ locale: string; id: string }> = [];
  for (const locale of LOCALES) {
    for (const entry of entries) {
      params.push({ locale, id: entry.slug });
    }
  }
  return params;
}

interface SignalDetailPageProps {
  params: Promise<{ locale: string; id: string }>;
}

export async function generateMetadata({
  params,
}: SignalDetailPageProps): Promise<Metadata> {
  const { locale, id } = await params;
  if (!isValidLocale(locale) || !extractCanonicalSignalId(id)) return {};

  const payload = await getSignalDetailPayload(locale, id);
  if (!payload) return {};

  return buildSignalDetailMetadata({
    locale,
    item: payload.item,
  });
}

export default async function SignalDetailPage({
  params,
}: SignalDetailPageProps) {
  const { locale, id } = await params;
  if (!isValidLocale(locale) || !extractCanonicalSignalId(id)) {
    notFound();
  }

  const payload = await getSignalDetailPayload(locale, id);
  if (!payload) {
    notFound();
  }

  const canonicalSlug = payload.item.slug || buildSignalSeoSlug(payload.item);
  if (id !== canonicalSlug) {
    permanentRedirect(`/${locale}/signal/${encodeURIComponent(canonicalSlug)}`);
  }

  const jsonLd = buildSignalDetailJsonLd({
    locale,
    item: payload.item,
    benchmark: payload.benchmark,
  });

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c"),
        }}
      />
      <SignalDetailView payload={trimSignalDetailPayloadForClient(payload)} />
    </>
  );
}
