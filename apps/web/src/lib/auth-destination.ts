/**
 * Post-login destination from the `returnTo` search param.
 *
 * Only same-origin absolute paths are honored (deep links such as
 * /messages/<id> survive the login redirect); anything that could
 * leave the origin — protocol-relative //host, backslashes, schemes,
 * whitespace/control characters — and the auth pages themselves fall
 * back to /home. Query strings are dropped: the _auth guard only ever
 * stores `location.pathname`, so a query here is hand-crafted.
 */
const BLOCKED = new Set(["/login", "/register", "/forgot-password", "/reset-password"]);

export function getAuthDestination(returnTo?: string): string {
  if (!returnTo) return "/home";
  const path = returnTo.split(/[?#]/)[0] ?? "";
  if (
    !path.startsWith("/") ||
    path.startsWith("//") ||
    path.includes("\\") ||
    /[\s\u0000-\u001f\u007f]/.test(path) ||
    BLOCKED.has(path)
  ) {
    return "/home";
  }
  return path;
}
