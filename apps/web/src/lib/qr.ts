import QRCode from "qrcode";

/**
 * QR codes for invite links (Etap 1), via the `qrcode` package
 * (byte mode, error correction M). Rendered as an inline SVG string the
 * settings UI injects; generation is local, no network.
 */

export type QrMatrix = { size: number; modules: boolean[][] };

/** Raw module matrix for `text` (true = dark module), quiet zone excluded. */
export function qrMatrix(text: string): QrMatrix {
  const code = QRCode.create(text, { errorCorrectionLevel: "M" });
  const size = code.modules.size;
  const data = code.modules.data;
  const modules: boolean[][] = [];
  for (let y = 0; y < size; y += 1) {
    const row: boolean[] = [];
    for (let x = 0; x < size; x += 1) row.push(Boolean(data[y * size + x]));
    modules.push(row);
  }
  return { size, modules };
}

/**
 * Standalone SVG for `text` with a 2-module quiet zone. Dark modules use
 * currentColor so the code follows the theme; background stays transparent
 * (the caller puts it on a light surface for scanability).
 */
export function qrSvg(text: string, title: string): string {
  const { size, modules } = qrMatrix(text);
  const quiet = 2;
  const total = size + quiet * 2;
  let path = "";
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (modules[y]?.[x]) path += `M${x + quiet} ${y + quiet}h1v1h-1z`;
    }
  }
  const safeTitle = title.replace(/[<>&"]/g, "");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" role="img" aria-label="${safeTitle}"><title>${safeTitle}</title><path d="${path}" fill="currentColor"/></svg>`;
}
