import { useLocation } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

import { authClient } from "@/lib/auth-client";
import { ClientErrorDeduper } from "@/lib/beta7";
import { securePathClass } from "@/lib/e2ee/secure-paths";
import { nativeDmBuild } from "@/lib/e2ee/native-dm-config";
import { trpcClient } from "@/utils/trpc";

import { PwaUpdatePrompt } from "./pwa-update";
import { BetaTour } from "./tour";

export function isCriticalFlowPath(pathname: string) {
  const path = pathname.replace(/\/$/, "");
  return securePathClass(pathname) !== "ordinary" || ["/login", "/register", "/onboarding", "/forgot-password", "/reset-password", "/identity", "/secure-messages", "/messages"].some(
    prefix => path === prefix || path.startsWith(prefix + "/"),
  );
}

/** Never report arbitrary error strings from private message UI. In a native
 * candidate build, asynchronous crypto errors can arrive after navigation, so
 * disable this generic reporter for the whole candidate document. */
export function shouldCaptureClientErrors(pathname: string, nativeCandidate = nativeDmBuild) {
  const path = pathname.replace(/\/$/, "");
  return !nativeCandidate && securePathClass(pathname) === "ordinary" && !["/messages", "/secure-messages"].some(prefix => path === prefix || path.startsWith(prefix + "/"));
}

/**
 * Beta launch chrome mounted once in the root route (Etap Beta 7):
 * client error capture into ErrorLog, PWA update prompt, and — for
 * signed-in users outside auth/onboarding/admin — guided tour.
 */
export function Beta7Chrome() {
  const { data: session } = authClient.useSession();
  const pathname = useLocation({ select: (location) => location.pathname });
  const deduper = useRef(new ClientErrorDeduper());

  useEffect(() => {
    const report = (message: string, stack?: string) => {
      const path = window.location.pathname;
      // Encrypted message and recovery flows must not send error details to the server.
      if (!shouldCaptureClientErrors(path)) return;
      if (!deduper.current.shouldReport(message, path)) return;
      void trpcClient.beta.reportClientError
        .mutate({ message: message.slice(0, 2000), stack: stack?.slice(0, 12000), path })
        .catch(() => undefined);
    };
    const onError = (event: ErrorEvent) => {
      report(event.message || "error", event.error instanceof Error ? event.error.stack : undefined);
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      const reason: unknown = event.reason;
      report(
        reason instanceof Error ? reason.message : String(reason),
        reason instanceof Error ? reason.stack : undefined,
      );
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);

  const criticalFlow = isCriticalFlowPath(pathname);
  const quietPath =
    criticalFlow ||
    pathname === "/" ||
    ["/terms", "/privacy", "/community-guidelines", "/cookies", "/compare"].includes(pathname.replace(/\/$/, "")) ||
    pathname.startsWith("/login") ||
    pathname.startsWith("/register") ||
    pathname.startsWith("/onboarding") ||
    pathname.startsWith("/admin");

  return (
    <>
      <PwaUpdatePrompt deferred={criticalFlow} />
      {session && !quietPath ? (
        <BetaTour />
      ) : null}
    </>
  );
}
