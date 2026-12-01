import React from "react";
import { BrandLogoMark } from "@/components/brand-logo-icon";

function PulseBlock({ className }: { className: string }) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse rounded-md bg-slate-200/80 dark:bg-slate-800/85 ${className}`}
    />
  );
}

function SignalCardSkeleton({ accentClass }: { accentClass: string }) {
  return (
    <div className="rounded-xl border border-slate-200/90 bg-white p-4 sm:p-5 dark:border-slate-800 dark:bg-[#111827]">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <PulseBlock className="h-4 w-24" />
          <PulseBlock className="h-4 w-16" />
        </div>
        <div className="flex items-center gap-2">
          <PulseBlock className="h-5 w-20 rounded-full" />
          <PulseBlock className="h-5 w-11" />
        </div>
      </div>

      <PulseBlock className="h-6 w-4/5 sm:w-3/4" />

      <div
        className={`mt-3.5 space-y-2.5 rounded-lg border border-slate-100 border-l-4 bg-slate-50/85 p-3.5 dark:border-slate-800/80 dark:bg-slate-900/60 ${accentClass}`}
      >
        <div className="space-y-1.5">
          <PulseBlock className="h-3.5 w-full" />
          <PulseBlock className="h-3.5 w-11/12" />
        </div>
        <div className="space-y-1.5 pt-1">
          <PulseBlock className="h-3.5 w-full" />
          <PulseBlock className="h-3.5 w-4/5" />
        </div>
        <div className="space-y-1.5 pt-1">
          <PulseBlock className="h-3.5 w-11/12" />
        </div>
      </div>

      <div className="mt-3.5 flex items-center justify-between gap-2 pt-1">
        <div className="flex items-center gap-1.5">
          <PulseBlock className="h-5 w-16" />
          <PulseBlock className="h-5 w-14" />
          <PulseBlock className="h-5 w-20 rounded-full" />
        </div>
        <div className="flex items-center gap-1.5">
          <PulseBlock className="h-7 w-16 rounded-lg" />
          <PulseBlock className="h-7 w-16 rounded-lg" />
        </div>
      </div>
    </div>
  );
}

export function RadarBoardSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading AI Founder Radar"
      className="min-h-screen bg-[#F8FAFC] text-slate-900 transition-colors dark:bg-[#090D16] dark:text-slate-100"
    >
      <span className="sr-only">Loading AI Founder Radar...</span>

      {/* Top Sticky Header (1:1 height & container width parity with RadarBoard) */}
      <header className="sticky top-0 z-40 h-14 border-b border-slate-200/90 bg-white/85 backdrop-blur-md dark:border-slate-800/90 dark:bg-[#090D16]/85">
        <div className="mx-auto flex h-full max-w-[1200px] items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2.5">
              <BrandLogoMark className="h-8 w-8 shrink-0" />
              <span className="text-base font-bold tracking-tight">
                AI Founder Radar
              </span>
            </div>
            <PulseBlock className="hidden h-7 w-24 rounded-full sm:block" />
          </div>

          <div className="flex items-center gap-2">
            <PulseBlock className="hidden h-8 w-52 rounded-lg md:block" />
            <PulseBlock className="h-8 w-16 rounded-lg" />
            <PulseBlock className="h-8 w-14 rounded-full" />
            <PulseBlock className="h-8 w-8 rounded-full" />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1200px] px-4 py-5 sm:px-6">
        {/* Daily Editorial Overview Banner Skeleton */}
        <div className="mb-5 rounded-2xl border border-slate-200/90 bg-white p-4 sm:p-5 dark:border-slate-800 dark:bg-[#111827]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <PulseBlock className="h-4 w-48 sm:w-64" />
              <PulseBlock className="h-4 w-20" />
            </div>
            <PulseBlock className="h-4 w-28" />
          </div>
          <div className="mt-3 space-y-2">
            <PulseBlock className="h-4 w-full" />
            <PulseBlock className="h-4 w-3/4" />
          </div>
        </div>

        {/* 12-Column Editorial Grid */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="lg:col-span-8">
            {/* Category Tabs Row */}
            <div className="mb-3 flex items-center gap-1.5 overflow-hidden py-1">
              <PulseBlock className="h-8 w-24 shrink-0 rounded-lg" />
              <PulseBlock className="h-8 w-24 shrink-0 rounded-lg" />
              <PulseBlock className="h-8 w-24 shrink-0 rounded-lg" />
              <PulseBlock className="h-8 w-24 shrink-0 rounded-lg" />
              <PulseBlock className="h-8 w-24 shrink-0 rounded-lg" />
            </div>

            {/* Source & Angle Filter Box */}
            <div className="mb-4 rounded-xl border border-slate-200/90 bg-white p-3 dark:border-slate-800 dark:bg-[#111827]">
              <div className="flex flex-wrap items-center gap-1.5">
                <PulseBlock className="h-6 w-14 rounded-md" />
                <PulseBlock className="h-6 w-24 rounded-md" />
                <PulseBlock className="h-6 w-24 rounded-md" />
                <PulseBlock className="h-6 w-20 rounded-md" />
                <PulseBlock className="h-6 w-20 rounded-md" />
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2.5 dark:border-slate-800/80">
                <PulseBlock className="h-5 w-20 rounded-md" />
                <PulseBlock className="h-5 w-16 rounded-md" />
                <PulseBlock className="h-5 w-24 rounded-md" />
                <PulseBlock className="h-5 w-18 rounded-md" />
              </div>
            </div>

            {/* Signal Cards Stream */}
            <div className="space-y-3.5">
              <SignalCardSkeleton accentClass="border-l-emerald-500 dark:border-l-emerald-400" />
              <SignalCardSkeleton accentClass="border-l-amber-500 dark:border-l-amber-400" />
              <SignalCardSkeleton accentClass="border-l-blue-600 dark:border-l-blue-400" />
              <SignalCardSkeleton accentClass="border-l-emerald-500 dark:border-l-emerald-400" />
            </div>
          </div>

          {/* Right Sticky Sidebar */}
          <aside className="space-y-3.5 lg:col-span-4">
            <div className="rounded-xl border border-slate-200/90 bg-white p-4 dark:border-slate-800 dark:bg-[#111827]">
              <PulseBlock className="mb-3 h-4 w-40" />
              <div className="space-y-2.5">
                <PulseBlock className="h-11 w-full rounded-lg" />
                <PulseBlock className="h-11 w-full rounded-lg" />
                <PulseBlock className="h-11 w-full rounded-lg" />
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/90 bg-white p-4 dark:border-slate-800 dark:bg-[#111827]">
              <PulseBlock className="mb-3 h-4 w-44" />
              <div className="space-y-2">
                <PulseBlock className="h-10 w-full rounded-lg" />
                <PulseBlock className="h-10 w-full rounded-lg" />
                <PulseBlock className="h-10 w-full rounded-lg" />
                <PulseBlock className="h-10 w-full rounded-lg" />
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/90 bg-white p-4 dark:border-slate-800 dark:bg-[#111827]">
              <PulseBlock className="mb-2 h-4 w-44" />
              <PulseBlock className="mb-3 h-3.5 w-full" />
              <PulseBlock className="h-9 w-full rounded-lg" />
            </div>
          </aside>
        </div>
      </main>
    </div>
  );
}

export function SignalDetailSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading Signal Analysis"
      className="min-h-screen bg-[#F8FAFC] text-slate-900 transition-colors dark:bg-[#090D16] dark:text-slate-100"
    >
      <span className="sr-only">Loading Signal Analysis...</span>

      <header className="sticky top-0 z-40 h-14 border-b border-slate-200/90 bg-white/85 backdrop-blur-md dark:border-slate-800/90 dark:bg-[#090D16]/85">
        <div className="mx-auto flex h-full max-w-[1040px] items-center justify-between gap-2.5 px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <BrandLogoMark className="h-8 w-8 shrink-0" />
            <span className="text-base font-bold tracking-tight">
              AI Founder Radar
            </span>
          </div>
          <PulseBlock className="hidden h-7 w-36 rounded-lg sm:block" />
          <div className="flex items-center gap-2">
            <PulseBlock className="h-8 w-14 rounded-full" />
            <PulseBlock className="h-8 w-20 rounded-lg" />
            <PulseBlock className="h-8 w-8 rounded-full" />
          </div>
        </div>
      </header>

      {/* Breadcrumb Bar */}
      <div className="border-b border-slate-200/80 bg-white/60 dark:border-slate-800/70 dark:bg-[#111827]/50">
        <div className="mx-auto flex max-w-[1040px] items-center gap-2 px-4 py-2.5 sm:px-6">
          <PulseBlock className="h-3.5 w-16" />
          <PulseBlock className="h-3.5 w-24" />
          <PulseBlock className="h-3.5 w-28" />
        </div>
      </div>

      <main className="mx-auto max-w-[1040px] px-4 py-6 sm:px-6">
        {/* Main Signal Breakdown Card */}
        <div className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-7 dark:border-slate-800 dark:bg-[#111827]">
          <div className="mb-4 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <PulseBlock className="h-4 w-28" />
              <PulseBlock className="h-4 w-20" />
            </div>
            <div className="flex items-center gap-2">
              <PulseBlock className="h-6 w-24 rounded-full" />
              <PulseBlock className="h-6 w-12" />
            </div>
          </div>

          <PulseBlock className="h-7 w-5/6 sm:h-8" />
          <PulseBlock className="mt-2 h-4 w-1/2" />

          <div className="mt-5 space-y-4 rounded-xl border border-slate-200/80 border-l-4 border-l-emerald-500 bg-slate-50/90 p-4 sm:p-5 dark:border-slate-800 dark:border-l-emerald-400 dark:bg-slate-900/65">
            <div className="space-y-1.5">
              <PulseBlock className="h-3.5 w-24" />
              <PulseBlock className="h-4 w-full" />
            </div>
            <div className="space-y-1.5 border-t border-slate-200/60 pt-3 dark:border-slate-800/80">
              <PulseBlock className="h-3.5 w-28" />
              <PulseBlock className="h-4 w-11/12" />
            </div>
            <div className="space-y-1.5 border-t border-slate-200/60 pt-3 dark:border-slate-800/80">
              <PulseBlock className="h-3.5 w-28" />
              <PulseBlock className="h-4 w-4/5" />
            </div>
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-2.5 border-t border-slate-100 pt-5 dark:border-slate-800/90">
            <PulseBlock className="h-9 w-36 rounded-lg" />
            <PulseBlock className="h-9 w-32 rounded-lg" />
            <PulseBlock className="h-9 w-28 rounded-lg" />
            <PulseBlock className="h-9 w-32 rounded-lg" />
          </div>
        </div>

        {/* Fact Sheet Table Skeleton */}
        <div className="mt-6 rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6 dark:border-slate-800 dark:bg-[#111827]">
          <PulseBlock className="mb-4 h-5 w-64" />
          <div className="space-y-2.5">
            <PulseBlock className="h-9 w-full rounded-lg" />
            <PulseBlock className="h-9 w-full rounded-lg" />
            <PulseBlock className="h-9 w-full rounded-lg" />
            <PulseBlock className="h-9 w-full rounded-lg" />
            <PulseBlock className="h-9 w-full rounded-lg" />
          </div>
        </div>

        {/* FAQ Skeleton */}
        <div className="mt-6 rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6 dark:border-slate-800 dark:bg-[#111827]">
          <PulseBlock className="mb-4 h-5 w-56" />
          <div className="space-y-4">
            <div className="space-y-1.5">
              <PulseBlock className="h-4 w-3/4" />
              <PulseBlock className="h-3.5 w-full" />
              <PulseBlock className="h-3.5 w-5/6" />
            </div>
            <div className="space-y-1.5">
              <PulseBlock className="h-4 w-2/3" />
              <PulseBlock className="h-3.5 w-full" />
              <PulseBlock className="h-3.5 w-4/5" />
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

export function StaticDocSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading Document"
      className="min-h-screen bg-[#F8FAFC] text-slate-900 transition-colors dark:bg-[#090D16] dark:text-slate-100"
    >
      <span className="sr-only">Loading Document...</span>

      <header className="sticky top-0 z-40 h-14 border-b border-slate-200/90 bg-white/85 backdrop-blur-md dark:border-slate-800/90 dark:bg-[#090D16]/85">
        <div className="mx-auto flex h-full max-w-[920px] items-center justify-between gap-2.5 px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <BrandLogoMark className="h-8 w-8 shrink-0" />
            <span className="text-base font-bold tracking-tight">
              AI Founder Radar
            </span>
          </div>
          <div className="flex items-center gap-2">
            <PulseBlock className="h-8 w-14 rounded-full" />
            <PulseBlock className="h-8 w-8 rounded-full" />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[920px] px-4 py-8 sm:px-6">
        <div className="rounded-2xl border border-slate-200/90 bg-white p-6 sm:p-8 dark:border-slate-800 dark:bg-[#111827]">
          <PulseBlock className="h-4 w-40" />
          <PulseBlock className="mt-3 h-8 w-4/5" />
          <div className="mt-5 space-y-2.5">
            <PulseBlock className="h-4 w-full" />
            <PulseBlock className="h-4 w-11/12" />
            <PulseBlock className="h-4 w-3/4" />
          </div>
          <div className="mt-8 space-y-3">
            <PulseBlock className="h-20 w-full rounded-xl" />
            <PulseBlock className="h-20 w-full rounded-xl" />
            <PulseBlock className="h-20 w-full rounded-xl" />
          </div>
        </div>
      </main>
    </div>
  );
}
