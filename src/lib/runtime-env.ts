import { resolveEnvString } from "@/db/d1";
import type { WorkerEnv } from "@/worker/types";

const SAFE_TURNSTILE_SITEKEY_RE = /^[A-Za-z0-9_-]{8,80}$/;

function hasEffectiveEnvValue(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === "string") return value.trim().length > 0;
  return true;
}

export function mergeAstroServerEnvLayers(layers: {
  processEnv?: Record<string, unknown> | null;
  metaEnv?: Record<string, unknown> | null;
  cfEnv?: Record<string, unknown> | null;
}): WorkerEnv {
  const merged: Record<string, unknown> = {};

  if (layers.processEnv && typeof layers.processEnv === "object") {
    for (const [k, v] of Object.entries(layers.processEnv)) {
      if (hasEffectiveEnvValue(v)) merged[k] = v;
    }
  }

  if (layers.metaEnv && typeof layers.metaEnv === "object") {
    for (const [k, v] of Object.entries(layers.metaEnv)) {
      if (hasEffectiveEnvValue(v) && !hasEffectiveEnvValue(merged[k])) {
        merged[k] = v;
      }
    }
  }

  if (layers.cfEnv && typeof layers.cfEnv === "object") {
    for (const [k, v] of Object.entries(layers.cfEnv)) {
      if (hasEffectiveEnvValue(v)) {
        merged[k] = v;
      }
    }
  }

  return merged as WorkerEnv;
}

/**
 * Unified server environment resolver for Astro 6 Hybrid (works seamlessly across
 * Node SSG `astro build`, local `astro dev`, and Cloudflare `workerd` SSR).
 */
export async function resolveAstroServerEnv(): Promise<WorkerEnv> {
  const processEnv =
    typeof process !== "undefined" && process.env
      ? (process.env as Record<string, unknown>)
      : null;

  const metaEnv = (
    import.meta as unknown as { env?: Record<string, unknown> }
  ).env;

  let cfEnv: Record<string, unknown> | null = null;
  try {
    const cfModName = "cloudflare:workers";
    const cfMod = (await import(/* @vite-ignore */ cfModName)) as {
      env?: Record<string, unknown>;
    };
    if (cfMod?.env && typeof cfMod.env === "object") {
      cfEnv = cfMod.env;
    }
  } catch {
    // Running in Node SSG build worker where `cloudflare:workers` is not active
  }

  return mergeAstroServerEnvLayers({ processEnv, metaEnv, cfEnv });
}

export function resolveTurnstileSiteKey(
  env?: Record<string, unknown> | null
): string | undefined {
  const isDev = Boolean(
    (import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV
  );
  if (isDev && resolveEnvString(env, "TURNSTILE_ENFORCE_IN_DEV") !== "true") {
    const devKey = resolveEnvString(env, "DEV_TURNSTILE_SITE_KEY");
    return devKey && SAFE_TURNSTILE_SITEKEY_RE.test(devKey)
      ? devKey
      : undefined;
  }

  const raw =
    resolveEnvString(env, "NEXT_PUBLIC_TURNSTILE_SITE_KEY") ||
    resolveEnvString(env, "PUBLIC_TURNSTILE_SITE_KEY");
  return raw && SAFE_TURNSTILE_SITEKEY_RE.test(raw) ? raw : undefined;
}
