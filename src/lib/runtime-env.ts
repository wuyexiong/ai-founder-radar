import { resolveEnvString } from "@/db/d1";
import type { WorkerEnv } from "@/worker/types";

const SAFE_TURNSTILE_SITEKEY_RE = /^[A-Za-z0-9_-]{8,80}$/;

/**
 * Unified server environment resolver for Astro 6 Hybrid (works seamlessly across
 * Node SSG `astro build`, local `astro dev`, and Cloudflare `workerd` SSR).
 */
export async function resolveAstroServerEnv(): Promise<WorkerEnv> {
  const merged: Record<string, unknown> = {};

  if (typeof process !== "undefined" && process.env) {
    for (const [k, v] of Object.entries(process.env)) {
      if (v !== undefined) merged[k] = v;
    }
  }

  const metaEnv = (
    import.meta as unknown as { env?: Record<string, unknown> }
  ).env;
  if (metaEnv && typeof metaEnv === "object") {
    for (const [k, v] of Object.entries(metaEnv)) {
      if (v !== undefined && merged[k] === undefined) {
        merged[k] = v;
      }
    }
  }

  try {
    const cfModName = "cloudflare:workers";
    const cfMod = (await import(/* @vite-ignore */ cfModName)) as {
      env?: Record<string, unknown>;
    };
    if (cfMod?.env && typeof cfMod.env === "object") {
      for (const [k, v] of Object.entries(cfMod.env)) {
        if (v !== undefined) {
          merged[k] = v;
        }
      }
    }
  } catch {
    // Running in Node SSG build worker where `cloudflare:workers` is not active
  }

  return merged as WorkerEnv;
}

export function resolveTurnstileSiteKey(
  env?: Record<string, unknown> | null
): string | undefined {
  const raw =
    resolveEnvString(env, "NEXT_PUBLIC_TURNSTILE_SITE_KEY") ||
    resolveEnvString(env, "PUBLIC_TURNSTILE_SITE_KEY");
  return raw && SAFE_TURNSTILE_SITEKEY_RE.test(raw) ? raw : undefined;
}
