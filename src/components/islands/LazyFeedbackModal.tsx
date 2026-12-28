import { useEffect, useRef, useState } from "preact/hooks";
import type { Locale } from "@/i18n/config";
import type { FeedbackIslandCopy } from "@/i18n/island-copy";
import { trackRadarEvent } from "@/lib/analytics";
import {
  AFR_OPEN_FEEDBACK_EVENT,
  type OpenFeedbackDetail,
} from "@/lib/island-events";
import type { FeedbackModal as FeedbackModalType } from "./FeedbackModal";

export function LazyFeedbackModal({
  locale,
  copy,
  turnstileSiteKey,
}: {
  locale: Locale;
  copy: FeedbackIslandCopy;
  turnstileSiteKey?: string;
}) {
  const [LoadedModal, setLoadedModal] = useState<
    typeof FeedbackModalType | null
  >(null);
  const openerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (import.meta.env.SSR || LoadedModal) return;

    let loading = false;
    const loadModal = (placement: string, explicitOpener?: HTMLElement | null) => {
      if (explicitOpener) {
        openerRef.current = explicitOpener;
      } else if (document.activeElement instanceof HTMLElement) {
        openerRef.current = document.activeElement;
      }
      trackRadarEvent("feedback_open", { locale, placement });
      if (loading) return;
      loading = true;
      void import("./FeedbackModal")
        .then((mod) => {
          setLoadedModal(() => mod.FeedbackModal);
        })
        .catch(() => {
          loading = false;
        });
    };

    const onOpenEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<OpenFeedbackDetail>).detail;
      loadModal(detail?.placement || "event");
    };

    const onDelegatedClick = (ev: MouseEvent) => {
      const target = (ev.target as Element | null)?.closest?.(
        "[data-open-feedback]"
      );
      if (!target) return;
      ev.preventDefault();
      const placement =
        target.getAttribute("data-open-feedback") || "delegated";
      loadModal(placement, target instanceof HTMLElement ? target : null);
    };

    window.addEventListener(AFR_OPEN_FEEDBACK_EVENT, onOpenEvent);
    document.addEventListener("click", onDelegatedClick);
    return () => {
      window.removeEventListener(AFR_OPEN_FEEDBACK_EVENT, onOpenEvent);
      document.removeEventListener("click", onDelegatedClick);
    };
  }, [LoadedModal, locale]);

  if (!LoadedModal) return null;

  return (
    <LoadedModal
      locale={locale}
      copy={copy}
      turnstileSiteKey={turnstileSiteKey}
      initialOpen={true}
      initialOpener={openerRef.current}
    />
  );
}
