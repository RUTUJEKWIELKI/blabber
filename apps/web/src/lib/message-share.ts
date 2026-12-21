const KEY = "incommon:pending-message-share";
const TTL = 20 * 60_000;
const MARKER = "continueShare";
const MARKER_VALUE = "pending";

export const MESSAGE_SHARE_RESUME = "/messages?" + MARKER + "=" + MARKER_VALUE;

export type MessageShare = { invite?: string; stickerPack?: string };

function isInbox(pathname: string) {
  return pathname === "/messages" || pathname === "/messages/";
}

function token(values: string[], length: number) {
  const value = values[0];
  return values.length === 1 && value?.length === length && /^[a-f0-9]+$/.test(value) ? value : undefined;
}

export function readMessageShare(pathname: string, search: string, hash = ""): MessageShare | undefined {
  if (!isInbox(pathname) || search.length > 4096 || hash.length > 4096) return;
  const query = new URLSearchParams(search);
  const fragment = new URLSearchParams(hash.replace(/^#/, ""));
  const invite = token([...query.getAll("invite"), ...fragment.getAll("invite")], 48);
  const stickerPack = token([...query.getAll("stickerPack"), ...fragment.getAll("stickerPack")], 36);
  return invite || stickerPack ? { invite, stickerPack } : undefined;
}

export function hasMessageShareResume(pathname: string, search: string) {
  if (!isInbox(pathname) || search.length > 4096) return false;
  const values = new URLSearchParams(search).getAll(MARKER);
  return values.length === 1 && values[0] === MARKER_VALUE;
}

export function rememberMessageShare(share: MessageShare, now = Date.now()) {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify({ ...share, expiresAt: now + TTL }));
    return true;
  } catch {
    return false;
  }
}

export function takeMessageShare(now = Date.now()): MessageShare | undefined {
  try {
    const encoded = window.sessionStorage.getItem(KEY);
    window.sessionStorage.removeItem(KEY);
    if (!encoded) return;
    const value = JSON.parse(encoded);
    if (!value || typeof value.expiresAt !== "number" || value.expiresAt <= now || value.expiresAt > now + TTL) return;
    const invite = token([value.invite], 48);
    const stickerPack = token([value.stickerPack], 36);
    return invite || stickerPack ? { invite, stickerPack } : undefined;
  } catch {
    return undefined;
  }
}
