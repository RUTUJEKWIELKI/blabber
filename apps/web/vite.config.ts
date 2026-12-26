import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import { varlockVitePlugin } from "@varlock/vite-integration";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import { DEFAULT_OG_IMAGE_PATH } from "./src/lib/social-image";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { productionDmProtectedAssetPaths, productionDmWorkerSource } from "./native-production-dm-worker";
import { INERT_NATIVE_PREVIEW_WORKER, INERT_NATIVE_PRODUCTION_WORKER, nativeBuildGate, nativePreviewDeploymentOrigin, type NativeBuildAudience } from "./native-preview-build";

function staticSocialImage(serverUrl: string | undefined) {
  const configured = serverUrl ? URL.parse(serverUrl) : null;
  const canonical = "https://www.incommon.rocks";
  const origin = configured && !configured.username && !configured.password &&
      ["https:", "http:"].includes(configured.protocol)
    ? configured.origin === "https://incommon.rocks" ? canonical : configured.origin
    : canonical;
  return new URL(DEFAULT_OG_IMAGE_PATH, origin).href;
}

let webMode = "production";
let webRoot = process.cwd();
let nativeBuild: NativeBuildAudience = "off";
let productionDmWorker = "";
const hostedWorker = () => nativeBuild === "production" ? INERT_NATIVE_PRODUCTION_WORKER : INERT_NATIVE_PREVIEW_WORKER;

export default defineConfig({
  server: {
    port: 3001,
  },
  resolve: {
    tsconfigPaths: true,
  },
  build: {
    // Long-lived vendor code in its own chunks: app deploys then only
    // invalidate the app chunks, and the browser caches react/router/
    // query across releases. Route chunks stay auto-split by the
    // TanStack Router plugin; livekit stays in the lazy room-stage
    // chunk. See docs/performance.md for measured sizes.
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return "vendor-react";
          if (id.includes("@tanstack/react-router") || id.includes("@tanstack/router-core"))
            return "vendor-router";
          if (id.includes("@tanstack/react-query") || id.includes("@tanstack/query-core"))
            return "vendor-query";
          return undefined;
        },
      },
    },
  },
  plugins: [
    {
      name: "incommon-static-social-preview",
      configResolved(config) {
        webMode = config.mode;
        webRoot = config.root;
      },
      transformIndexHtml(html) {
        const env = loadEnv(webMode, webRoot, "VITE_");
        const image = staticSocialImage(process.env.VITE_SERVER_URL ?? env.VITE_SERVER_URL);
        // Only a parsed, origin-relative HTTPS/HTTP URL enters the raw head.
        return html.replaceAll("__INCOMMON_OG_IMAGE__", image);
      },
    },
    {
      name: "incommon-native-crypto-off-build-guard",
      apply: "build",
      config(config, { mode }) {
        const env = { ...loadEnv(mode, config.root ?? process.cwd(), "VITE_"), ...process.env };
        // Preview uses the actual generated deployment system URL. Production
        // uses a separate explicit canonical-origin assertion. The full gate
        // below validates both and rejects invalid metadata before output.
        return { define: {
          __INCOMMON_NATIVE_PREVIEW_ORIGIN__: JSON.stringify(
            env.VITE_E2EE_NATIVE_MLS_PREVIEW_PILOT === "true" ? nativePreviewDeploymentOrigin(env) ?? "" : "",
          ),
          __INCOMMON_NATIVE_PRODUCTION_ORIGIN__: JSON.stringify(
            (env.VITE_E2EE_NATIVE_MLS_PRODUCTION_PILOT === "true" || env.VITE_E2EE_NATIVE_MLS_PRODUCTION_DM_PILOT === "true") ? env.VITE_E2EE_NATIVE_MLS_PRODUCTION_ORIGIN ?? "" : "",
          ),
        } };
      },
      configResolved(config) {
        const env = loadEnv(config.mode, config.root, "VITE_");
        nativeBuild = nativeBuildGate({ ...env, ...process.env }, config.isProduction);
      },
      async generateBundle(_options, bundle) {
        // The build-gate calculation precedes all output. The scoped hosted
        // build must never publish an active app-shell service worker.
        if (nativeBuild === "preview" || nativeBuild === "production") {
          this.emitFile({ type: "asset", fileName: "sw.js", source: hostedWorker() });
          return;
        }
        if (nativeBuild === "production-dm") {
          const ordinary=await readFile(resolve(webRoot,"public/sw.js"),"utf8");
          productionDmWorker=productionDmWorkerSource(ordinary,productionDmProtectedAssetPaths(bundle));
          this.emitFile({type:"asset",fileName:"sw.js",source:productionDmWorker});
          return;
        }
        if (nativeBuild === "local") return;
        // Catch an accidental eager import through ordinary Messages.
        // An OFF build must not ship executable native cryptography.
        for (const [filename, item] of Object.entries(bundle)) {
          if (/core_crypto_ffi/i.test(filename)) {
            this.error("Native MLS WASM included in a disabled-pilot build");
          }
          if (item.type !== "chunk") continue;
          for (const moduleId of Object.keys(item.modules)) {
            if (/(?:\/@wireapp\/core-crypto\/|\/age-encryption\/)/.test(moduleId)) {
              this.error("Native MLS or archive implementation included in a disabled-pilot build");
            }
          }
        }
      },
      async writeBundle(options) {
        if (nativeBuild === "production-dm") {
          const generated = await readFile(resolve(webRoot, options.dir ?? "dist", "sw.js"),"utf8");
          if (!productionDmWorker || generated!==productionDmWorker) this.error("Native DM production worker differs from the reviewed no-takeover variant");
          return;
        }
        if (nativeBuild !== "preview" && nativeBuild !== "production") return;
        // Vite copies public assets too. Verify the actual generated worker
        // file, not just Rollup metadata; an unexpected overwrite aborts.
        const artifact = resolve(webRoot, options.dir ?? "dist", "sw.js");
        if (await readFile(artifact, "utf8") !== hostedWorker()) {
          this.error("Native MLS hosted build emitted a non-inert service worker");
        }
      },
    },
    varlockVitePlugin({ ssrInjectMode: "auto-load" }),
    tailwindcss(),
    tanstackRouter({
      target: "react",
      autoCodeSplitting: true,
      routeFileIgnorePattern: ".*\\.test\\.tsx$",
    }),
    react(),
  ],
});
