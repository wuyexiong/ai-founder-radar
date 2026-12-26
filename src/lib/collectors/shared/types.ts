import type { SignalMetaFields, SourcePlatform } from "@/types/signal";

export interface GitHubStats {
  totalStars: number;
  starsDelta: number;
  deltaKind: "today" | "per_day";
}

export interface RawFetchedItem {
  title: string;
  summary: string;
  url: string;
  sourcePlatform: SourcePlatform;
  sourceSublabel: string;
  rawMetric: string;
  publishedAt: string;
  githubStats?: GitHubStats;
  launchMeta?: SignalMetaFields;
}
