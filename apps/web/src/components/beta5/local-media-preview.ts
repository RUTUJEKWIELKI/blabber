/** Never mint a navigable URL for a file solely because its declared MIME type
 * or extension looks like media. These are container signatures, not a safety
 * verdict on a whole file. Only native image/video decoders consume the result. */
const types = {
  "image/jpeg": "image", "image/png": "image", "image/webp": "image",
  "image/avif": "image", "image/gif": "image",
  "video/mp4": "video", "video/webm": "video", "video/ogg": "video",
} as const;

export function localMediaKind(type: string) {
  return Object.hasOwn(types, type) ? types[type as keyof typeof types] : null;
}

function matchesHeader(type: string, bytes: Uint8Array) {
  const starts = (s: string, i = 0) => [...s].every((c, n) => bytes[i + n] === c.charCodeAt(0));
  switch (type) {
    case "image/jpeg": return bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
    case "image/png": return starts("\x89PNG\r\n\x1a\n");
    case "image/webp": return starts("RIFF") && starts("WEBP", 8);
    case "image/gif": return starts("GIF87a") || starts("GIF89a");
    case "video/webm": return starts("\x1a\x45\xdf\xa3");
    case "video/ogg": return starts("OggS") && bytes[4] === 0;
    case "video/mp4": return bytes.length >= 16 && starts("ftyp", 4);
    case "image/avif": {
      if (bytes.length < 16 || !starts("ftyp", 4)) return false;
      const end = Math.min(bytes.length, new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0));
      for (let i = 8; i + 4 <= end; i += 4) {
        if (i !== 12 && (starts("avif", i) || starts("avis", i))) return true;
      }
      return false;
    }
    default: return false;
  }
}

/** A file input never supplies a URL. Construct the source from our own origin
 * and a single canonical UUID minted by the browser. Reject arbitrary blob,
 * network, opaque-origin or document URLs rather than repairing them. */
function localObjectSource(value: string) {
  const { origin, protocol } = window.location;
  if (protocol !== "https:" && protocol !== "http:") return null;
  const prefix = `blob:${origin}/`;
  if (!value.startsWith(prefix)) return null;
  const id = value.slice(prefix.length);
  if (id.length !== 36 || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  return prefix + encodeURIComponent(id);
}

/** Owns the reader and URL for exactly one selection, including stale reads. */
export function openLocalMedia(file: File, ready: (src: string) => void, fail: () => void) {
  const reader = new FileReader();
  let active = true;
  let owned: string | null = null;
  const release = () => {
    if (owned === null) return;
    const url = owned;
    owned = null;
    URL.revokeObjectURL(url);
  };
  reader.onload = () => {
    if (!active) return;
    if (!(reader.result instanceof ArrayBuffer) || !matchesHeader(file.type, new Uint8Array(reader.result))) {
      fail(); return;
    }
    try {
      owned = URL.createObjectURL(file);
      const src = localObjectSource(owned);
      if (src) {
        ready(src);
        return;
      }
    } catch { /* No usable preview source. */ }
    // Rejection ends ownership now, not on a later UI effect cleanup.
    release();
    fail();
  };
  reader.onerror = () => { if (active) fail(); };
  try { reader.readAsArrayBuffer(file.slice(0, 256)); } catch { fail(); }
  return () => {
    active = false;
    reader.onload = null;
    reader.onerror = null;
    if (reader.readyState === FileReader.LOADING) reader.abort();
    release();
  };
}
