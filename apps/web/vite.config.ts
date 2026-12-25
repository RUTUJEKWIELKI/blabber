import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import { varlockVitePlugin } from "@varlock/vite-integration";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import { DEFAULT_OG_IMAGE_PATH } from "./src/lib/social-image";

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
