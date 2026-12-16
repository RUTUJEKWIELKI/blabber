import { navPageForPath } from "./navigation";

export function isDiscussionPath(path: string): boolean {
  return /^\/posts\/[A-Za-z0-9_-]{1,128}\/?$/.test(path);
}

/**
 * The auth guard stores location.pathname, never a URL, query or fragment.
 * Email, passkey and OAuth sign-ins use the same set of app destinations;
 * API paths and redirects are not navigation targets. The destination is
 * only a hint: the authenticated route still checks the reader's access.
 */
export function getAuthDestination(returnTo?: string): string {
  if (typeof returnTo !== "string") return "/home";
  const path = (returnTo.split(/[?#]/, 1)[0] ?? "").replace(/\/$/, "");
  if (isDiscussionPath(path)) return path;
  if (/^\/(messages|users|users\/by-username)\/[A-Za-z0-9_-]{1,128}$/.test(path)) {
    return path;
  }
  if (path.startsWith("/tags/")) {
    try {
      const tag = decodeURIComponent(path.slice(6));
      if (/^[\p{L}\p{N}_]{1,50}$/u.test(tag)) return `/tags/${encodeURIComponent(tag)}`;
    } catch { /* malformed tags fall back to Home */ }
    return "/home";
  }
  if (["/onboarding", "/help", "/changelog"].includes(path)) return path;
  return /^\/[a-z-]+$/.test(path) && typeof navPageForPath(path) === "string" ? path : "/home";
}
