import localDatasetRaw from "@/data/local-signals.json";
import { matchCanonicalTopics } from "@/lib/seo-taxonomy";
import type { RawSignalRecord } from "@/lib/signals-repo";
import type { RadarDataset } from "@/types/signal";

const localDataset = localDatasetRaw as RadarDataset;

export function getLocalDataset(): RadarDataset {
  return localDataset;
}

export function getLocalRawRecords(): RawSignalRecord[] {
  const dossiers = localDataset.dossiers ?? {};
  return [...localDataset.items]
    .sort((a, b) => {
      if (a.dateKey !== b.dateKey) {
        return b.dateKey.localeCompare(a.dateKey);
      }
      return b.score - a.score;
    })
    .map((item) => ({
      ...item,
      topics: matchCanonicalTopics(item),
      ...(dossiers[item.id] ? { hasDossier: true } : {}),
      publishedAt: item.publishedAt,
    }));
}
