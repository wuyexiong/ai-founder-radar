import { readFileSync } from "node:fs";
import { defineConfig, sessionDrivers } from "astro/config";
import cloudflare from "@astrojs/cloudflare";
import preact from "@astrojs/preact";
import tailwindcss from "@tailwindcss/vite";

function afrBuildSnapshotPlugin() {
  const virtualId = "virtual:afr-build-snapshot";
  const resolvedId = `\0${virtualId}`;
  return {
    name: "afr-build-snapshot",
    resolveId(id) {
      if (id === virtualId) return resolvedId;
      return undefined;
    },
    load(id) {
      if (id !== resolvedId) return undefined;
      try {
        const snapshotUrl = new URL(
          "./.cache/build-snapshot.json",
          import.meta.url
        );
        const raw = readFileSync(snapshotUrl, "utf8");
        return `export default ${raw};`;
      } catch {
        return "export default null;";
      }
    },
  };
}

export default defineConfig({
  site: "https://radar.aibuildon.com",
  output: "static",
  trailingSlash: "never",
  build: { format: "file" },
  // Disable Cloudflare KV session binding injection via inert memory driver (zero KV namespaces created)
  session: { driver: sessionDrivers.memory() },
  // Disable runtime sharp/image bindings; all OG cards and icons are served via static passthrough
  adapter: cloudflare({ imageService: "passthrough" }),
  integrations: [preact()],
  vite: {
    plugins: [tailwindcss(), afrBuildSnapshotPlugin()],
    envPrefix: ["PUBLIC_", "NEXT_PUBLIC_"],
    optimizeDeps: {
      include: [
        "@astrojs/preact/server.js",
        "preact",
        "preact/hooks",
        "preact/compat",
        "preact/jsx-runtime",
        "preact-render-to-string",
        "lucide-preact",
      ],
    },
  },
});
