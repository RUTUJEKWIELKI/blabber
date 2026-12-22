/**
 * chat.signal payload bound (security audit 2026-12-22, item 3).
 * The payload is WebRTC signaling data (SDP offer/answer, ICE
 * candidate) persisted to the call_signal table and relayed to the
 * peer. It was z.unknown() with no bound, so one call could store
 * and fan out arbitrarily large JSON. Real SDP descriptions are a
 * few KiB (tens with many codecs); 64 KiB serialized is generous
 * headroom while keeping rows and realtime events small. The shape
 * must be a plain object, which is what the web client sends
 * ({sdp}, RTCIceCandidateInit, {} for hangup/reject).
 */
export const SIGNAL_PAYLOAD_MAX_BYTES = 64 * 1024;

export function isValidSignalPayload(payload: unknown): boolean {
  if (payload === undefined) return true;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  let serialized: string;
  try {
    serialized = JSON.stringify(payload);
  } catch {
    return false; // circular / excessively nested
  }
  return new TextEncoder().encode(serialized).length <= SIGNAL_PAYLOAD_MAX_BYTES;
}
