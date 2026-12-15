import { sanitizeSavedSignalItem } from "@/lib/saved-portability";
import type { ClientSignalItem } from "@/types/signal";

export const SAVED_ITEMS_STORAGE_KEY = "afr-saved-items";
export const LEGACY_BOOKMARKS_STORAGE_KEY = "indieradar-bookmarks";

export const AFR_OPEN_FEEDBACK_EVENT = "afr:open-feedback";
export const AFR_OPEN_X_SHARE_EVENT = "afr:open-x-share";
export const AFR_SEARCH_CHANGE_EVENT = "afr:search-change";
export const AFR_FOCUS_SEARCH_EVENT = "afr:focus-search";
export const AFR_TOGGLE_SAVED_TAB_EVENT = "afr:toggle-saved-tab";
export const AFR_SAVED_STATE_EVENT = "afr:saved-state";
export const AFR_FOCUS_SIGNAL_EVENT = "afr:focus-signal";
export const AFR_RESET_BOARD_HOME_EVENT = "afr:reset-board-home";
export const AFR_DETAIL_BOOKMARKS_SYNC_EVENT = "afr:detail-bookmarks-sync";

export interface OpenFeedbackDetail {
  placement: string;
}

export interface OpenXShareDetail {
  item: ClientSignalItem;
  placement: "card" | "detail";
}

export interface SearchChangeDetail {
  query: string;
  source: "header" | "board";
}

export interface SavedStateDetail {
  count: number;
  savedTabActive: boolean;
}

export function dispatchOpenFeedback(placement: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<OpenFeedbackDetail>(AFR_OPEN_FEEDBACK_EVENT, {
      detail: { placement },
    })
  );
}

export function dispatchOpenXShare(
  item: ClientSignalItem,
  placement: "card" | "detail"
): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<OpenXShareDetail>(AFR_OPEN_X_SHARE_EVENT, {
      detail: { item, placement },
    })
  );
}

export function loadSavedSnapshotsFromStorage(
  liveItems: readonly ClientSignalItem[] = []
): {
  nextMap: Record<string, ClientSignalItem>;
  migrated: boolean;
} {
  const nextMap: Record<string, ClientSignalItem> = {};
  let migrated = false;
  if (typeof window === "undefined") {
    return { nextMap, migrated };
  }

  try {
    const rawSnapshots = JSON.parse(
      localStorage.getItem(SAVED_ITEMS_STORAGE_KEY) || "{}"
    );
    if (rawSnapshots && typeof rawSnapshots === "object") {
      for (const [id, snap] of Object.entries(
        rawSnapshots as Record<string, unknown>
      )) {
        const valid = sanitizeSavedSignalItem(snap);
        if (valid && id === valid.id) {
          nextMap[valid.id] = valid;
        }
      }
    }

    const legacyIds = JSON.parse(
      localStorage.getItem(LEGACY_BOOKMARKS_STORAGE_KEY) || "[]"
    );
    if (Array.isArray(legacyIds)) {
      for (const id of legacyIds) {
        if (typeof id === "string" && !nextMap[id]) {
          const matched = liveItems.find((it) => it.id === id);
          if (matched) {
            nextMap[id] = matched;
            migrated = true;
          }
        }
      }
    }

    for (const it of liveItems) {
      const prev = nextMap[it.id];
      if (prev) {
        nextMap[it.id] = {
          ...it,
          ...(prev.userVerdict ? { userVerdict: prev.userVerdict } : {}),
          ...(prev.userNote ? { userNote: prev.userNote } : {}),
        };
      }
    }
  } catch {
    // ignore restricted storage or malformed json
  }

  return { nextMap, migrated };
}

export function writeSavedSnapshotsToStorage(
  map: Record<string, ClientSignalItem>
): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(SAVED_ITEMS_STORAGE_KEY, JSON.stringify(map));
    localStorage.setItem(
      LEGACY_BOOKMARKS_STORAGE_KEY,
      JSON.stringify(Object.keys(map))
    );
  } catch {
    // ignore quota errors
  }
}
