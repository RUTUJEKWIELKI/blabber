import { hasMessageShareResume, MESSAGE_SHARE_RESUME } from "./message-share";
import { navPageForPath } from "./navigation";
import { playReturnPath } from "./play-hub";
import { ENCRYPTION_SETTINGS_PATH } from "./e2ee/secure-paths";
import { secureReturnPath } from "./e2ee/continuation-path";

export function isDiscussionPath(path: string): boolean {
  return /^\/posts\/[A-Za-z0-9_-]{1,128}\/?$/.test(path);
}

/**
 * The auth guard stores location.pathname or the token-free Messages resume marker.
 * Email, passkey and OAuth sign-ins use the same set of app destinations;
 * API paths and redirects are not navigation targets. The destination is
 * only a hint: the authenticated route still checks the reader's access.
 */
export function getAuthDestination(returnTo?: string): string {
  if (typeof returnTo !== "string") return "/home";
  const [pathname = "", search = ""] = (returnTo.split("#", 1)[0] ?? "").split("?", 2);
  const path = pathname.replace(/\/$/, "");
  if (hasMessageShareResume(pathname, search)) return MESSAGE_SHARE_RESUME;
  if (isDiscussionPath(path)) return path;
  if (pathname === ENCRYPTION_SETTINGS_PATH && !search) return ENCRYPTION_SETTINGS_PATH;
  if (path === "/secure-messages") return secureReturnPath(search);
  if (path === "/play") return playReturnPath(search);
  if (/^\/(messages|profile|users|users\/by-username)\/[A-Za-z0-9_-]{1,128}$/.test(path)) {
    return path;
  }
  if (path.startsWith("/tags/")) {
    try {
      const tag = decodeURIComponent(path.slice(6));
      if (/^[\p{L}\p{N}_]{1,50}$/u.test(tag)) return `/tags/${encodeURIComponent(tag)}`;
    } catch { /* malformed tags fall back to Home */ }
    return "/home";
  }
  if (["/onboarding", "/help", "/changelog", "/terms", "/privacy", "/community-guidelines", "/cookies", "/compare"].includes(path)) return path;
  return /^\/[a-z-]+$/.test(path) && typeof navPageForPath(path) === "string" ? path : "/home";
}
