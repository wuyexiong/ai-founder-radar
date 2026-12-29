import type { Locale } from "@/i18n/config";
import { BOARD_AND_FILTERS_COPY } from "./domains/board-and-filters";
import {
  CARD_AND_LENSES_COPY,
  getCardLensLabels,
} from "./domains/card-and-lenses";
import { HUBS_AND_ARCHIVES_COPY } from "./domains/hubs-and-archives";
import { MODALS_AND_SHARE_COPY } from "./domains/modals-and-share";
import { NAV_AND_LAYOUT_COPY } from "./domains/nav-and-layout";
import { SIDEBAR_AND_NEWSLETTER_COPY } from "./domains/sidebar-and-newsletter";
import type {
  BoardAndFiltersSlice,
  CardAndLensesSlice,
  CardLensLabels,
  Dictionary,
  HubsAndArchivesSlice,
  ModalsAndShareSlice,
  NavAndLayoutSlice,
  SidebarAndNewsletterSlice,
} from "./domains/types";

export { getCardLensLabels };
export type {
  BoardAndFiltersSlice,
  CardAndLensesSlice,
  CardLensLabels,
  Dictionary,
  HubsAndArchivesSlice,
  ModalsAndShareSlice,
  NavAndLayoutSlice,
  SidebarAndNewsletterSlice,
};

function assembleDictionary(locale: Locale): Dictionary {
  return {
    ...NAV_AND_LAYOUT_COPY[locale],
    ...BOARD_AND_FILTERS_COPY[locale],
    ...CARD_AND_LENSES_COPY[locale],
    ...SIDEBAR_AND_NEWSLETTER_COPY[locale],
    ...MODALS_AND_SHARE_COPY[locale],
    ...HUBS_AND_ARCHIVES_COPY[locale],
  };
}

const cachedDictionaries: Partial<Record<Locale, Dictionary>> = {};

export function getDictionary(locale: Locale): Dictionary {
  const safeLocale: Locale =
    locale === "zh" || locale === "zh-TW" || locale === "ja" ? locale : "en";
  const hit = cachedDictionaries[safeLocale];
  if (hit) return hit;
  const built = assembleDictionary(safeLocale);
  cachedDictionaries[safeLocale] = built;
  return built;
}

export const dictionaries: Record<Locale, Dictionary> = {
  get en() {
    return getDictionary("en");
  },
  get zh() {
    return getDictionary("zh");
  },
  get "zh-TW"() {
    return getDictionary("zh-TW");
  },
  get ja() {
    return getDictionary("ja");
  },
};
