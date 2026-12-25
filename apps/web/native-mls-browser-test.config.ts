// Test-only, localhost-only Vite fixture. Never include a test page in public/.
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, mergeConfig, searchForWorkspaceRoot } from "vite";
import base from "./vite.config";

export default defineConfig(({ command, mode }) => {
  if (command !== "serve" || mode !== "test" || process.env.CI !== "true" || process.env.NODE_ENV !== "test") {
    throw new Error("This configuration is for the disposable native MLS browser test only");
  }
  const origin = new URL(process.env.CORS_ORIGIN ?? "");
  if (origin.protocol !== "http:" || !["localhost", "127.0.0.1"].includes(origin.hostname) || !origin.port) {
    throw new Error("Expected a loopback-only browser test origin");
  }
  return mergeConfig(base, defineConfig({
    // Separate alternate-port disposable fixtures cannot overwrite each other's
    // Vite dependency optimization cache.
    cacheDir: resolve(process.cwd(), "node_modules/.vite-native-mls-browser-" + origin.port),
    optimizeDeps: { exclude: ["@wireapp/core-crypto"] },
    server: {
      host: "127.0.0.1",
      port: Number(origin.port),
      strictPort: true,
      fs: { allow: [searchForWorkspaceRoot(process.cwd()), realpathSync(resolve(process.cwd(), "node_modules/@wireapp/core-crypto"))] },
    },
    plugins: [{
      name: "native-mls-browser-test-only-document",
      configureServer(server) {
        server.middlewares.use("/native-mls-browser-acceptance.local.html", (request, response) => {
          if (request.method !== "GET") { response.statusCode = 405; response.end(); return; }
          response.setHeader("Content-Type", "text/html; charset=utf-8");
          response.setHeader("Cache-Control", "no-store");
          response.end("<!doctype html><meta charset=utf-8><title>Disposable native MLS browser test</title>");
        });
      },
    }],
  }));
});
