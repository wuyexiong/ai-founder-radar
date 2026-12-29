import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, sessionDrivers } from "astro/config";
import cloudflare from "@astrojs/cloudflare";
import preact from "@astrojs/preact";
import tailwindcss from "@tailwindcss/vite";

function afrDevTrailingSlashPlugin() {
  return {
    name: "afr-dev-trailing-slash",
    configureServer(server) {
      // Prepend ahead of Astro's internal `trailingSlash: "never"` 404 middleware
      // so local `astro dev` mirrors production Workers Static Assets `drop-trailing-slash`.
      return () => {
        server.middlewares.stack.unshift({
          route: "",
          handle(req, res, next) {
            if (
              (req.method === "GET" || req.method === "HEAD") &&
              typeof req.url === "string"
            ) {
              const qIdx = req.url.indexOf("?");
              const pathname = qIdx >= 0 ? req.url.slice(0, qIdx) : req.url;
              const search = qIdx >= 0 ? req.url.slice(qIdx) : "";
              if (
                pathname.length > 1 &&
                pathname.endsWith("/") &&
                !pathname.startsWith("/@") &&
                !pathname.startsWith("/__") &&
                !pathname.startsWith("/src/") &&
                !pathname.startsWith("/node_modules/") &&
                !pathname.startsWith("/api/")
              ) {
                const stripped = pathname.replace(/\/+$/, "") || "/";
                res.statusCode = 307;
                res.setHeader("Location", `${stripped}${search}`);
                res.setHeader("Cache-Control", "no-store");
                res.end();
                return;
              }
            }
            next();
          },
        });
      };
    },
  };
}

function afrBuildSnapshotPlugin() {
  const virtualId = "virtual:afr-build-snapshot";
  const resolvedId = `\0${virtualId}`;
  const snapshotFilePath = fileURLToPath(
    new URL("./.cache/build-snapshot.json", import.meta.url)
  );
  return {
    name: "afr-build-snapshot",
    resolveId(id) {
      if (id === virtualId) return resolvedId;
      return undefined;
    },
    load(id) {
      if (id !== resolvedId) return undefined;
      this.addWatchFile(snapshotFilePath);
      try {
        const raw = readFileSync(snapshotFilePath, "utf8");
        return `export default ${raw};`;
      } catch {
        return "export default null;";
      }
    },
    configureServer(server) {
      server.watcher.add(snapshotFilePath);
      const target = resolve(snapshotFilePath);
      const invalidateSnapshot = (changedPath) => {
        if (resolve(changedPath) !== target) return;
        for (const env of Object.values(server.environments ?? {})) {
          const mod = env?.moduleGraph?.getModuleById(resolvedId);
          if (mod) {
            env.moduleGraph.invalidateModule(mod);
          }
        }
        server.ws.send({ type: "full-reload" });
      };
      server.watcher.on("change", invalidateSnapshot);
      server.watcher.on("add", invalidateSnapshot);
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
    plugins: [
      afrDevTrailingSlashPlugin(),
      tailwindcss(),
      afrBuildSnapshotPlugin(),
    ],
    envPrefix: ["PUBLIC_", "NEXT_PUBLIC_"],
    optimizeDeps: {
      include: [
        "@astrojs/preact/server.js",
        "@astrojs/preact/client-dev.js",
        "preact",
        "preact/hooks",
        "preact/compat",
        "preact/jsx-runtime",
        "preact/jsx-dev-runtime",
        "preact/debug",
        "preact/devtools",
        "preact-render-to-string",
        "clsx",
      ],
    },
    build: {
      sourcemap: false,
    },
    environments: {
      ssr: {
        build: {
          minify: "esbuild",
          sourcemap: false,
        },
        optimizeDeps: {
          include: ["@astrojs/cloudflare/entrypoints/server", "hono"],
        },
      },
    },
  },
});
