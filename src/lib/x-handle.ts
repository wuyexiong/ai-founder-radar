const X_HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;

export function normalizeXHandle(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^@+/, "");
  if (!X_HANDLE_RE.test(cleaned)) return null;
  return cleaned;
}

export function getConfiguredXHandle(
  env?: Record<string, unknown> | null
): string | null {
  const envPublic =
    typeof env?.PUBLIC_X_HANDLE === "string" ? env.PUBLIC_X_HANDLE.trim() : "";
  const envNextPublic =
    typeof env?.NEXT_PUBLIC_X_HANDLE === "string"
      ? env.NEXT_PUBLIC_X_HANDLE.trim()
      : "";
  const fromEnv = envPublic || envNextPublic || undefined;
  const metaEnv = (
    import.meta as unknown as { env?: Record<string, string | undefined> }
  ).env;
  const fromImportMeta =
    metaEnv?.PUBLIC_X_HANDLE?.trim() ||
    metaEnv?.NEXT_PUBLIC_X_HANDLE?.trim() ||
    undefined;
  const procEnv = typeof process !== "undefined" ? process.env : undefined;
  const fromProcess =
    procEnv?.PUBLIC_X_HANDLE?.trim() ||
    procEnv?.NEXT_PUBLIC_X_HANDLE?.trim() ||
    undefined;
  return normalizeXHandle(fromEnv ?? fromImportMeta ?? fromProcess);
}
