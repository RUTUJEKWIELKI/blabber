import { File, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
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
  const [resource, setResource] = useState<{ file: globalThis.File; url: string } | null>(null);
  const [hasError, setHasError] = useState(false);
  const photo = !!file && ["image/jpeg","image/png","image/webp","image/avif","image/gif"].includes(file.type);
  const video = !!file && ["video/mp4","video/webm","video/ogg"].includes(file.type);
  useEffect(() => {
    setHasError(false);
    if (!file || !(photo || video)) { setResource(null); return; }
    const url = URL.createObjectURL(file);
    setResource({file, url});
    return () => URL.revokeObjectURL(url);
  }, [file, photo, video]);
  const url = resource?.file === file ? resource?.url : null;
  const clear = () => {setFile(null);if(control.current)control.current.value="";};
  return <details className={`creator-player ${panelCls}`} onToggle={e=>{if(!e.currentTarget.open)clear();}}>
    <summary>{title}</summary><p className="mt-1 mb-3 text-sm text-muted-foreground">{hint}</p>
    <input ref={control} type="file" aria-label={title} className="block min-h-11 w-full min-w-0 max-w-full rounded-lg border border-border p-2 text-sm"
      onChange={event => setFile(event.target.files?.[0] ?? null)} />
    {file && <div className="mt-3 min-w-0 rounded-xl border border-border p-3">
      <div className="flex items-center gap-2"><File aria-hidden="true" size={18}/><span className="min-w-0 flex-1 text-sm break-all">{file.name}</span>
        <span className="text-xs tabular-nums text-muted-foreground">{new Intl.NumberFormat(language, {style:"unit",unit:"kilobyte",maximumFractionDigits:1}).format(file.size / 1000)}</span>
        <button type="button" className="inline-grid size-11 shrink-0 place-items-center rounded-lg hover:bg-muted" aria-label={t("common.clear")} onClick={()=>{clear();control.current?.focus();}}><X size={16}/></button>
      </div>
      {url && !hasError && (photo
        ? <img src={url} alt={file.name} className="mx-auto max-h-80 max-w-full object-contain" onError={()=>setHasError(true)}/>
        : <video src={url} controls playsInline preload="metadata" className="mx-auto max-h-80 max-w-full" onError={()=>setHasError(true)}/>)}
      {hasError && <p role="status" className="text-sm text-muted-foreground">{t("extras.loadError")}</p>}
    </div>}
  </details>;
}
