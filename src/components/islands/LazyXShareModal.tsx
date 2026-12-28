import { useEffect, useRef, useState } from "preact/hooks";
import type { Locale } from "@/i18n/config";
import type { XShareIslandCopy } from "@/i18n/island-copy";
import {
  AFR_OPEN_X_SHARE_EVENT,
  type OpenXShareDetail,
} from "@/lib/island-events";
import type { ClientSignalItem } from "@/types/signal";
import type { XShareModal as XShareModalType } from "./XShareModal";

export function LazyXShareModal({
  locale,
  copy,
  siteUrl,
}: {
  locale: Locale;
  copy: XShareIslandCopy;
  siteUrl?: string;
}) {
  const [LoadedModal, setLoadedModal] = useState<
    typeof XShareModalType | null
  >(null);
  const pendingRef = useRef<{
    item: ClientSignalItem;
    placement: "card" | "detail";
    opener: HTMLElement | null;
  } | null>(null);

  useEffect(() => {
    if (import.meta.env.SSR || LoadedModal) return;

    let loading = false;
    const onOpen = (ev: Event) => {
      const detail = (ev as CustomEvent<OpenXShareDetail>).detail;
      if (!detail?.item) return;
      pendingRef.current = {
        item: detail.item,
        placement: detail.placement ?? "card",
        opener:
          document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null,
      };
      if (loading) return;
      loading = true;
      void import("./XShareModal")
        .then((mod) => {
          setLoadedModal(() => mod.XShareModal);
        })
        .catch(() => {
          loading = false;
        });
    };

    window.addEventListener(AFR_OPEN_X_SHARE_EVENT, onOpen);
    return () => {
      window.removeEventListener(AFR_OPEN_X_SHARE_EVENT, onOpen);
    };
  }, [LoadedModal]);

  if (!LoadedModal || !pendingRef.current) return null;

  return (
    <LoadedModal
      locale={locale}
      copy={copy}
      siteUrl={siteUrl}
      initialItem={pendingRef.current.item}
      initialPlacement={pendingRef.current.placement}
      initialOpener={pendingRef.current.opener}
    />
  );
}
