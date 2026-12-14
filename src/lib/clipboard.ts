interface LegacyCopyDocument {
  execCommand?: (commandId: string) => boolean;
}

/**
 * Copies plain text to the system clipboard using the modern Async Clipboard API
 * with an isolated fallback for older or non-HTTPS browser contexts.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to legacy textarea selection copy
  }

  if (typeof document !== "undefined") {
    try {
      const legacyDoc = document as unknown as LegacyCopyDocument;
      if (typeof legacyDoc.execCommand !== "function") {
        return false;
      }
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = legacyDoc.execCommand("copy");
      document.body.removeChild(ta);
      return Boolean(ok);
    } catch {
      return false;
    }
  }

  return false;
}
