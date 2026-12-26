import "./index.css";

import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createRouter } from "@tanstack/react-router";
import ReactDOM from "react-dom/client";

import Loader from "./components/loader";
import { routeTree } from "./routeTree.gen";
import { queryClient, trpc } from "./utils/trpc";
import { initWebVitals } from "./lib/web-vitals";
import { nativeDmBuild, nativeProductionDmBuild } from "./lib/e2ee/native-dm-config";
import { nativeWorkerDocumentUncontrolled } from "./lib/e2ee/native-worker-document";
import { securePilotBuild } from "./lib/e2ee/pilot-config";
import { registerOrdinaryNativePwa } from "./lib/e2ee/native-production-browser";

// Observe control from native document boot, not only after navigating to a
// crypto panel. An explicit retirement requires a fresh document.
if (nativeDmBuild) nativeWorkerDocumentUncontrolled();

const router = createRouter({
  routeTree,
  defaultPreload: "intent",
  scrollRestoration: true,
  scrollToTopSelectors: ['[data-scroll-restoration-id="workspace-content"]'],
  defaultPendingComponent: () => <Loader />,
  context: { trpc, queryClient },
  Wrap: function WrapComponent({ children }: { children: React.ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  },
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

const rootElement = document.getElementById("app");

if (!rootElement) {
  throw new Error("Root element not found");
}

if (!rootElement.innerHTML) {
  // Keep the static HTML metadata for no-JS crawlers. Once the router takes
  // over, its hoisted tags must be the only copies.
  document.head.querySelectorAll("[data-static-head-fallback]").forEach((tag) => tag.remove());
  const root = ReactDOM.createRoot(rootElement);
  root.render(<RouterProvider router={router} />);
}

// A configured collector and a current choice on this browser are both required.
// Do not install optional measurement observers in an experimental encrypted build.
if (import.meta.env.PROD && !securePilotBuild && !nativeDmBuild) {
  initWebVitals(import.meta.env.VITE_WEB_VITALS_ENDPOINT as string | undefined,
    (sync) => router.subscribe("onResolved", sync));
}

// PWA: cache the app shell for offline use. Production only, so the dev
// server and HMR are never served stale assets.
// Experimental encrypted inbox runs on an isolated fresh staging origin.
// Do not install a worker or telemetry in that build. An older active worker
// is detected by the secure route. The explicit first-party retirement
// action is separate from application boot and never registers a worker.
if (import.meta.env.PROD && !securePilotBuild && nativeProductionDmBuild && "serviceWorker" in navigator) {
  window.addEventListener("load", () => { void registerOrdinaryNativePwa(); });
} else if (import.meta.env.PROD && !securePilotBuild && !nativeDmBuild && "serviceWorker" in navigator) {
  window.addEventListener("load", () => { void registerOrdinaryNativePwa(false); });
}
