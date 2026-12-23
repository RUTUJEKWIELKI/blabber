import { Button } from "@blabber/ui/components/button";
import { ModalOverlay } from "@blabber/ui/components/overlay";
import { Computer, Crop as CropIcon, Minus, Plus, RotateCw, Smartphone, Undo2, X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { clamp, moveCrop, encodeCrop, INITIAL_CROP, keepAnimatedOriginal, outputFrame, paintCrop, type Crop, type FramePoint, type Size } from "@/lib/artwork-crop";
import { useI18n } from "@/lib/i18n";
import { cropLabels } from "@/lib/i18n/artwork-crop";
import { PROFILE_COVER_RATIOS } from "@/lib/profile-cover";

type Props = {
  file: File;
  kind: "avatar" | "banner";
  conversation?: boolean;
  onClose: () => void;
  onApply: (file: File) => void;
};
// The portal is outside the feed's accent scope. Use the same ink/paper
// pair as body text, also on hover and press, for every chosen accent.
const primaryAction = "min-h-11 min-w-0 whitespace-normal bg-foreground text-background hover:bg-foreground hover:underline active:bg-foreground";
type Decoded = { image: HTMLImageElement; size: Size; url: string; originalOnly: boolean };
const ratioFor = (phone: boolean, conversation: boolean) => conversation
  // The thread's container-query heights are 48px at 390px and 96px at 960px.
  ? (phone ? 390 / 48 : 960 / 96)
  : (phone ? PROFILE_COVER_RATIOS.phone : PROFILE_COVER_RATIOS.desktop);

export function ArtworkCropEditor({ file, kind, conversation = false, onClose, onApply }: Props) {
  const { t, language } = useI18n();
  const labels = cropLabels(language);
  const title = useId();
  const hint = useId();
  const [decoded, setDecoded] = useState<Decoded | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [crop, setCrop] = useState<Crop>(INITIAL_CROP);
  const stage = useRef<HTMLCanvasElement>(null);
  const phone = useRef<HTMLCanvasElement>(null);
  const desktop = useRef<HTMLCanvasElement>(null);
  const mounted = useRef(true);
  const submitted = useRef(false);
  const pointers = useRef(new Map<number, FramePoint>());
  function framePoint(canvas: HTMLCanvasElement, clientX: number, clientY: number) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return { x: (clientX - rect.left) * canvas.width / rect.width, y: (clientY - rect.top) * canvas.height / rect.height };
  }
  const output = outputFrame(kind, conversation);
  const live = decoded !== null && !decoded.originalOnly && !failed;

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    let active = true;
    let url = "";
    const image = new Image();
    void (async () => {
      try {
        const originalOnly = await keepAnimatedOriginal(file);
        if (!active) return;
        url = URL.createObjectURL(file);
        await new Promise<void>((resolve, reject) => {
          image.onload = () => resolve();
          image.onerror = reject;
          image.src = url;
        });
        if (!active) return;
        const size = { width: image.naturalWidth, height: image.naturalHeight };
        if (!size.width || !size.height || size.width * size.height > 64_000_000) {
          setFailed(true);
        } else {
          setDecoded({ image, size, url, originalOnly });
        }
      } catch {
        if (active) setFailed(true);
      }
    })();
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [file]);

  // Both previews sample the very same bitmap we pass to the encoder, then
  // apply the corresponding cover center-crop. No second source-file transform.
  useLayoutEffect(() => {
    const canvas = stage.current;
    if (!decoded || !live || !canvas) return;
    if (!paintCrop(canvas, decoded.image, decoded.size, crop)) { setFailed(true); return; }
    for (const ref of [phone, desktop]) {
      if (ref.current) paintCrop(ref.current, canvas, canvas, INITIAL_CROP);
    }
  }, [crop, decoded, live]);

  async function apply() {
    if (!stage.current || !live || submitted.current) return;
    submitted.current = true;
    setBusy(true);
    try {
      const fileOut = await encodeCrop(stage.current, conversation ? 512 * 1024 : 8 * 1024 * 1024);
      if (!mounted.current) return;
      if (!fileOut) { setFailed(true); return; }
      onApply(fileOut);
    } catch { if (mounted.current) setFailed(true); }
    finally { if (mounted.current) { submitted.current = false; setBusy(false); } }
  }

  function useOriginal() {
    if (submitted.current) return;
    submitted.current = true;
    onApply(file);
  }

  return (
    <ModalOverlay open onClose={onClose} aria-labelledby={title} sheet className="max-w-2xl border border-border bg-card text-card-foreground shadow-(--shadow-dialog)">
      <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5 sm:px-6">
        <h2 id={title} className="flex min-w-0 items-center gap-2 text-lg font-bold tracking-tight">
          <CropIcon aria-hidden="true" className="size-5 shrink-0 text-primary-text" />{labels.title}
        </h2>
        <Button type="button" variant="ghost" size="icon" className="min-h-11 min-w-11" aria-label={t("common.closeDialog")} onClick={onClose}><X aria-hidden="true" /></Button>
      </header>
      <div className="min-w-0 space-y-4 px-4 py-4 sm:px-6">
        {!decoded && !failed && <p role="status">{t("common.loading")}</p>}
        {failed && <p role="alert" className="text-sm text-destructive">{labels.failed}</p>}
        {decoded?.originalOnly && !failed && <p className="text-sm text-muted-foreground">{labels.keep}</p>}
        {live && <>
          <p id={hint} className="text-sm text-muted-foreground">{labels.hint}</p>
          <div className={kind === "avatar" ? "relative mx-auto max-w-[16rem] overflow-hidden rounded-xl bg-muted" : "relative overflow-hidden rounded-xl bg-muted"}>
            <canvas ref={stage} width={output.width} height={output.height} tabIndex={0} role="group"
              aria-label={labels.position} aria-describedby={hint} data-crop-stage=""
              className="block h-auto w-full touch-none cursor-grab select-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary active:cursor-grabbing"
              onKeyDown={(e) => {
                const steps: Record<string, [number, number]> = { ArrowLeft: [-1,0], ArrowRight: [1,0], ArrowUp: [0,-1], ArrowDown: [0,1] };
                const d = Object.hasOwn(steps, e.key) ? steps[e.key] : undefined;
                if (!d || busy) return;
                e.preventDefault();
                const by = e.shiftKey ? 0.2 : 0.04;
                setCrop(c => ({ ...c, x: clamp(c.x + d[0] * by,-1,1), y: clamp(c.y + d[1] * by,-1,1) }));
              }}
              onPointerDown={(e) => {
                if (busy || e.button !== 0 || pointers.current.size >= 2) return;
                const point = framePoint(e.currentTarget, e.clientX, e.clientY);
                if (!point) return;
                e.currentTarget.focus({ preventScroll: true });
                e.currentTarget.setPointerCapture?.(e.pointerId);
                pointers.current.set(e.pointerId, point);
              }}
              onPointerMove={(e) => {
                const previous = pointers.current.get(e.pointerId);
                if (!decoded || !previous || busy) return;
                const point = framePoint(e.currentTarget, e.clientX, e.clientY);
                if (!point) return;
                const other = [...pointers.current].find(([id]) => id !== e.pointerId)?.[1];
                pointers.current.set(e.pointerId, point);
                const midpoint = (a: FramePoint, b: FramePoint) => ({ x: (a.x+b.x)/2, y: (a.y+b.y)/2 });
                const from = other ? midpoint(previous, other) : previous;
                const to = other ? midpoint(point, other) : point;
                const oldDistance = other ? Math.hypot(previous.x-other.x,previous.y-other.y) : 0;
                const factor = other && oldDistance > 1 ? Math.hypot(point.x-other.x,point.y-other.y)/oldDistance : 1;
                setCrop(c => moveCrop(decoded.size, output, c, from, to, factor));
              }}
              onPointerUp={e => { pointers.current.delete(e.pointerId); }}
              onLostPointerCapture={e => { pointers.current.delete(e.pointerId); }}
              onPointerCancel={e => { pointers.current.delete(e.pointerId); }}
            />
            <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3" aria-hidden="true">
              {Array.from({ length: 9 }, (_, i) => <span key={i} className={`${i % 3 < 2 ? "border-r border-white/35" : ""} ${i < 6 ? "border-b border-white/35" : ""}`} />)}
            </div>
            {kind === "avatar" && <div aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-full border border-white/70 shadow-[0_0_0_10rem_rgba(0,0,0,.4)]" />}
          </div>
          <fieldset disabled={busy} className="min-w-0 space-y-2">
            <div className="flex min-w-0 items-center gap-1">
              <Button type="button" size="icon" variant="ghost" className="size-11 shrink-0" aria-label={labels.zoom + " −"} disabled={crop.zoom <= 1} onClick={() => setCrop(c => ({ ...c, zoom: clamp(c.zoom - .25, 1, 4) }))}><Minus aria-hidden="true" /></Button>
              <label className="flex min-w-0 flex-1 items-center gap-2 text-sm font-medium">
                <span className="sr-only">{labels.zoom}</span>
                <input type="range" aria-label={labels.zoom} min="1" max="4" step="0.05" value={crop.zoom} onChange={e => setCrop({ ...crop, zoom: Number(e.target.value) })} className="h-11 min-w-0 flex-1 accent-(--primary)" />
                <output className="min-w-11 text-end tabular-nums">{new Intl.NumberFormat(language, { style: "percent", maximumFractionDigits: 0 }).format(crop.zoom)}</output>
              </label>
              <Button type="button" size="icon" variant="ghost" className="size-11 shrink-0" aria-label={labels.zoom + " +"} disabled={crop.zoom >= 4} onClick={() => setCrop(c => ({ ...c, zoom: clamp(c.zoom + .25, 1, 4) }))}><Plus aria-hidden="true" /></Button>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" className="min-h-11" onClick={() => setCrop(c => ({ ...c, x: 0, y: 0, turns: (c.turns + 1) % 4 }))}><RotateCw aria-hidden="true" />{labels.rotate}</Button>
              <Button type="button" variant="ghost" className="min-h-11" onClick={() => setCrop(INITIAL_CROP)}><Undo2 aria-hidden="true" />{labels.reset}</Button>
              <Button type="button" variant="ghost" className="min-h-11 text-muted-foreground" onClick={useOriginal}>{labels.original}</Button>
            </div>
            <details>
              <summary className="min-h-11 cursor-pointer content-center text-sm font-medium">{labels.position}</summary>
              {(["x","y"] as const).map(axis => <label key={axis} className="flex min-w-0 items-center gap-3 text-sm">
                {axis === "x" ? labels.horizontal : labels.vertical}
                <input type="range" min="-1" max="1" step="0.01" value={crop[axis]} onChange={e => setCrop({ ...crop, [axis]: Number(e.target.value) })} className="h-11 min-w-0 flex-1 accent-(--primary)" />
              </label>)}
            </details>
          </fieldset>
        </>}
        {decoded && !failed && kind === "banner" && <section aria-label={labels.previews} className="space-y-2 border-t border-border pt-3">
          <h3 className="text-sm font-bold">{labels.previews}</h3>
          <div className="grid min-w-0 grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-end gap-3">
            {([true,false] as const).map(isPhone => {
              const width = isPhone ? 390 : 960;
              const height = Math.round(width / ratioFor(isPhone, conversation));
              const Icon = isPhone ? Smartphone : Computer;
              return <figure key={width} className="min-w-0">
                <div className="overflow-hidden rounded-md border border-border bg-muted">
                  {decoded.originalOnly ? <img src={decoded.url} alt="" style={{ aspectRatio: width/height }} className="block h-auto w-full object-cover" /> :
                    <canvas ref={isPhone ? phone : desktop} width={width} height={height} data-cover-preview={isPhone ? "phone" : "desktop"} aria-hidden="true" className="block h-auto w-full" />}
                </div>
                <figcaption className="mt-1 flex items-center gap-1 text-xs text-muted-foreground"><Icon aria-hidden="true" className="size-3.5 shrink-0"/>{isPhone ? labels.phone : labels.desktop}</figcaption>
              </figure>;
            })}
          </div>
        </section>}
      </div>
      <footer className="sticky bottom-0 flex min-w-0 justify-end gap-2 border-t border-border bg-card px-4 py-2 sm:px-6">
        <Button type="button" variant="ghost" className="min-h-11 min-w-0 whitespace-normal" onClick={onClose}>{t("common.cancel")}</Button>
        {live && <Button key="apply" type="button" className={primaryAction} disabled={busy} onClick={() => void apply()}>{labels.apply}</Button>}
        {(failed || decoded?.originalOnly) && <Button key="original" type="button" className={primaryAction} disabled={busy} onClick={useOriginal}>{labels.original}</Button>}
      </footer>
    </ModalOverlay>
  );
}
