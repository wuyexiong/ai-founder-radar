import fs from "node:fs";
import path from "node:path";
import { cloudflare } from "@cloudflare/vite-plugin";
import vinext from "vinext";
import { defineConfig } from "vite";

function hydratePublicVarsFromWrangler(): void {
  if (process.env.NODE_ENV === "test") return;
  try {
    const raw = fs.readFileSync(
      path.resolve(import.meta.dirname, "wrangler.jsonc"),
      "utf8"
    );
    const parsed = JSON.parse(raw) as { vars?: Record<string, string> };
    for (const [key, val] of Object.entries(parsed.vars ?? {})) {
      if (key.startsWith("NEXT_PUBLIC_") && typeof val === "string" && !process.env[key]) {
        process.env[key] = val;
      }
    }
  } catch {
    // ignore config parse fallback
  }
}

hydratePublicVarsFromWrangler();

export default defineConfig({
  plugins: [
    vinext(),
    cloudflare({
      configPath: "./wrangler.jsonc",
      viteEnvironment: {
        name: "rsc",
        childEnvironments: ["ssr"],
      },
    }),
  ],
});
