import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import { varlockVitePlugin } from "@varlock/vite-integration";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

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
