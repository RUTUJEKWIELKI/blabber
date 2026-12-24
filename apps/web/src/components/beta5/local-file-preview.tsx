import { File, X } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { localFilePreviewCopy } from "@/lib/i18n/creator-desk";
import { panelCls } from "@/components/extras/shared";

/** Never sends the selected File through tRPC, fetch, telemetry or storage.
 * Unknown/active formats get a metadata-only receipt, not a document iframe. */
export function LocalFilePreview() {
  const { t, language } = useI18n();
  const [title, hint] = localFilePreviewCopy(language);
  const control = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<globalThis.File | null>(null);
  const image = useRef<HTMLImageElement>(null);
  const movie = useRef<HTMLVideoElement>(null);
  const [hasError, setHasError] = useState(false);
  const photo = !!file && ["image/jpeg","image/png","image/webp","image/avif","image/gif"].includes(file.type);
  const video = !!file && ["video/mp4","video/webm","video/ogg"].includes(file.type);
  // Assign to the browser's typed media properties, not through an HTML
  // string. Only the browser-created URL of this selected File is used;
  // filenames remain text, including the image's accessible description.
  useLayoutEffect(() => {
    if (!file || hasError) return;
    const node = photo ? image.current : video ? movie.current : null;
    if (!node) return;
    const url = URL.createObjectURL(file);
    if (node instanceof HTMLImageElement) node.alt = file.name;
    node.src = url;
    return () => { node.removeAttribute("src"); URL.revokeObjectURL(url); };
  }, [file, photo, video, hasError]);
  const clear = () => {setHasError(false);setFile(null);if(control.current)control.current.value="";};
  return <details className={`creator-player ${panelCls}`} onToggle={e=>{if(!e.currentTarget.open)clear();}}>
    <summary>{title}</summary><p className="mt-1 mb-3 text-sm text-muted-foreground">{hint}</p>
    <input ref={control} type="file" aria-label={title} className="block min-h-11 w-full min-w-0 max-w-full rounded-lg border border-border p-2 text-sm"
      onChange={event => {setHasError(false);setFile(event.target.files?.[0] ?? null);}} />
    {file && <div className="mt-3 min-w-0 rounded-xl border border-border p-3">
      <div className="flex items-center gap-2"><File aria-hidden="true" size={18}/><span className="min-w-0 flex-1 text-sm break-all">{file.name}</span>
        <span className="text-xs tabular-nums text-muted-foreground">{new Intl.NumberFormat(language, {style:"unit",unit:"kilobyte",maximumFractionDigits:1}).format(file.size / 1000)}</span>
        <button type="button" className="inline-grid size-11 shrink-0 place-items-center rounded-lg hover:bg-muted" aria-label={t("common.clear")} onClick={()=>{clear();control.current?.focus();}}><X size={16}/></button>
      </div>
      {!hasError && (photo
        ? <img ref={image} alt="" className="mx-auto max-h-80 max-w-full object-contain" onError={()=>setHasError(true)}/>
        : video ? <video ref={movie} controls playsInline preload="metadata" className="mx-auto max-h-80 max-w-full" onError={()=>setHasError(true)}/> : null)}
      {hasError && <p role="status" className="text-sm text-muted-foreground">{t("extras.loadError")}</p>}
    </div>}
  </details>;
}
