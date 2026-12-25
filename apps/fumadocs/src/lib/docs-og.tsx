import { ImageResponse } from "next/og";

const ink = "#F5F1E8";
const accent = "#79DDF5";
const panel = "#11253A";
const soft = "#BED0DF";

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
function excerpt(value: string, limit: number) {
  const clean = value.slice(0, 2048).toWellFormed().replace(/[\p{Cc}\p{Bidi_Control}]/gu, " ").replace(/\s+/gu, " ").trim();
  const segments = Array.from(segmenter.segment(clean), ({ segment }) => segment);
  return segments.length > limit ? segments.slice(0, limit).join("").trimEnd() + "…" : clean;
}

/** Next's local PNG renderer; no fetched fonts, images, HTML strings or SVG
 * outputs. Docs are public editorial content, not a snapshot of a user page. */
export function docsOgImage(title: string, description: string | undefined, site: string) {
  const heading = excerpt(title, 100);
  const summary = excerpt(description ?? "", 164);
  const length = Array.from(segmenter.segment(heading)).length;
  return new ImageResponse(
    <div style={{ display: "flex", width: "100%", height: "100%", backgroundColor: "#0B1725", padding: 26, color: ink }}>
      <div style={{ display: "flex", width: "100%", height: "100%", position: "relative", backgroundColor: panel, border: "2px solid #2B4358", borderRadius: 26, padding: "42px 36px 32px" }}>
        <div style={{ display: "flex", position: "absolute", top: 40, left: 36, alignItems: "center", fontSize: 31, fontWeight: 700, gap: 12 }}>
          <div style={{ width: 9, height: 28, borderRadius: 4, backgroundColor: accent }} />
          {excerpt(site, 32)}
        </div>
        <div style={{ width: 38, height: 4, borderRadius: 2, backgroundColor: accent, position: "absolute", top: 55, right: 36 }} />
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", position: "absolute", top: 98, left: 36, width: 754, height: 356, gap: 22 }}>
          <div style={{ display: "flex", fontSize: length <= 32 ? 75 : length <= 63 ? 57 : 47, lineHeight: 1.07, fontWeight: 700, maxHeight: 219, overflow: "hidden", wordBreak: "break-word" }}>
            {heading}
          </div>
          {summary && <div style={{ display: "flex", fontSize: 33, color: soft, lineHeight: 1.2, maxHeight: 120, overflow: "hidden", wordBreak: "break-word" }}>{summary}</div>}
        </div>
        <div style={{ position: "absolute", top: 100, right: 36, width: 282, height: 362, backgroundColor: "#18364C", border: "2px solid #36586F", borderRadius: 24, display: "flex" }}>
          <div style={{ position: "absolute", left: 22, top: 22, width: 32, height: 4, borderRadius: 2, backgroundColor: accent }} />
          <div style={{ position: "absolute", left: 40, top: 82, width: 158, height: 208, border: "3px solid #36586F", borderRadius: 17 }} />
          <div style={{ display: "flex", flexDirection: "column", position: "absolute", left: 67, top: 59, width: 170, height: 217, padding: 23, border: `3px solid ${accent}`, borderRadius: 17, backgroundColor: panel, gap: 16 }}>
            <div style={{ width: 42, height: 9, borderRadius: 4, backgroundColor: ink, marginBottom: 15 }} />
            <div style={{ width: 109, height: 6, borderRadius: 3, backgroundColor: soft }} />
            <div style={{ width: 83, height: 6, borderRadius: 3, backgroundColor: soft }} />
            <div style={{ width: 109, height: 6, borderRadius: 3, backgroundColor: "#36586F" }} />
            <div style={{ width: 68, height: 6, borderRadius: 3, backgroundColor: "#36586F" }} />
          </div>
          <div style={{ position: "absolute", right: 24, bottom: 24, width: 20, height: 20, borderRadius: 10, backgroundColor: accent }} />
        </div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", position: "absolute", bottom: 0, left: 36, width: 1072, height: 82, borderTop: "1px solid #2B4358", fontSize: 27 }}>
          <span style={{ color: soft }}>incommon.rocks/docs</span>
          <span style={{ color: accent, fontSize: 25, fontWeight: 700 }}>incommon.</span>
        </div>
      </div>
    </div>,
    { width: 1200, height: 630 },
  );
}
