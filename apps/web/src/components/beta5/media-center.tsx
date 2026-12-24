import { Button } from "@blabber/ui/components/button";
import { Select } from "@blabber/ui/components/select";
import { OverlayPortal } from "@blabber/ui/components/overlay";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  ChevronLeft, ChevronRight, Download, Pencil, PictureInPicture2, RotateCw,
  X, ZoomIn, ZoomOut,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { EmptyBox, ErrorLine, inputCls, labelCls, LoadingLine, panelCls } from "@/components/extras/shared";
import {
  canvasFilter, cropRect, DEFAULT_FILTERS, type CropRatio, type PhotoFilters,
} from "@/lib/beta5";
import { LocalFilePreview } from "./local-file-preview";
import { creatorDeskCopy, mediaHttpsCopy } from "@/lib/i18n/creator-desk";
import { useI18n } from "@/lib/i18n";
import { useModal } from "@/lib/use-modal";
import { trpc } from "@/utils/trpc";

type MediaItem = {
  id: string; content: string; imageUrl: string; imageAlt: string | null;
  gallery: string[]; mine: boolean;
  author: { id: string; name: string; username: string | null; image: string | null };
  createdAt: string;
};

function Lightbox({ items, index, onClose, onIndex }: {
  items: MediaItem[]; index: number;
  onClose: () => void; onIndex: (index: number) => void;
}) {
  const { t, formatNumber } = useI18n();
  const [zoom, setZoom] = useState(1);
  const item = items[index];
  useEffect(() => { setZoom(1); }, [index]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (["ArrowRight", "ArrowLeft"].includes(e.key)) e.preventDefault();
      if (e.key === "ArrowRight") onIndex(Math.min(items.length - 1, index + 1));
      if (e.key === "ArrowLeft") onIndex(Math.max(0, index - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, items.length, onClose, onIndex]);
  const dialogRef = useModal(Boolean(item), onClose);
  if (!item) return null;
  return (
    <OverlayPortal>
    <div ref={dialogRef} className="creator-lightbox fixed inset-0 z-(--layer-overlay) bg-black/95 p-3 text-white pb-[max(.75rem,env(safe-area-inset-bottom))]" role="dialog" aria-modal="true"
      aria-label={item.imageAlt ?? t("beta5.mediaTitle")}>
      <div className="flex items-center justify-between gap-2 text-white">
        <p className="min-w-0 truncate text-sm">{item.author.name} · {formatNumber(index + 1)} / {formatNumber(items.length)}</p>
        <div className="flex gap-1">
          <Button type="button" size="sm" variant="ghost" className="min-h-11 min-w-11 text-white rounded-full font-semibold hover:bg-white/10 hover:text-white"
            aria-label={t("beta5.mediaZoomOut")} disabled={zoom <= 0.5} onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}>
            <ZoomOut className="size-5" aria-hidden="true" />
          </Button>
          <Button type="button" size="sm" variant="ghost" className="min-h-11 min-w-11 text-white rounded-full font-semibold hover:bg-white/10 hover:text-white"
            aria-label={t("beta5.mediaZoomIn")} disabled={zoom >= 4} onClick={() => setZoom((z) => Math.min(4, z + 0.25))}>
            <ZoomIn className="size-5" aria-hidden="true" />
          </Button>
          <Button type="button" size="sm" variant="ghost" className="min-h-11 min-w-11 text-white rounded-full font-semibold hover:bg-white/10 hover:text-white"
            aria-label={t("common.close")} onClick={onClose}>
            <X className="size-5" aria-hidden="true" />
          </Button>
        </div>
      </div>
      <div className="creator-lightbox-stage">
        <img
          src={item.imageUrl} alt={item.imageAlt ?? ""}
          className="max-h-full max-w-full rounded-xl object-contain"
          style={{ transform: `scale(${zoom})` }}
          onDoubleClick={() => setZoom((z) => (z > 1 ? 1 : 2))}
        />
      </div>
      <div className="creator-lightbox-footer">
        <Button type="button" size="sm" variant="ghost" className="min-h-11 min-w-11 shrink-0 text-white rounded-full font-semibold hover:bg-white/10 hover:text-white"
          aria-label={t("beta5.mediaPrev")} disabled={index === 0}
          onClick={() => onIndex(index - 1)}>
          <ChevronLeft className="size-6" aria-hidden="true" />
        </Button>
        <p className="line-clamp-2 text-center text-sm break-words">{item.content || item.author.name}</p>
        <Button type="button" size="sm" variant="ghost" className="min-h-11 min-w-11 shrink-0 text-white rounded-full font-semibold hover:bg-white/10 hover:text-white"
          aria-label={t("beta5.mediaNext")} disabled={index >= items.length - 1}
          onClick={() => onIndex(index + 1)}>
          <ChevronRight className="size-6" aria-hidden="true" />
        </Button>
      </div>
    </div>
    </OverlayPortal>
  );
}

function PhotoEditor({ item }: { item: MediaItem }) {
  const { t } = useI18n();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [rotation, setRotation] = useState(0);
  const [crop, setCrop] = useState<CropRatio>("free");
  const [filters, setFilters] = useState<PhotoFilters>(DEFAULT_FILTERS);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const image = new Image();
    image.crossOrigin = "anonymous";
    setReady(false);
    image.onload = () => {
      setFailed(false);
      const rect = cropRect(image.naturalWidth, image.naturalHeight, crop);
      const swapped = rotation % 180 !== 0;
      canvas.width = swapped ? rect.height : rect.width;
      canvas.height = swapped ? rect.width : rect.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) { setFailed(true); return; }
      ctx.filter = canvasFilter(filters);
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate((rotation * Math.PI) / 180);
      ctx.drawImage(image, rect.x, rect.y, rect.width, rect.height,
        -rect.width / 2, -rect.height / 2, rect.width, rect.height);
      setReady(true);
    };
    image.onerror = () => setFailed(true);
    image.src = item.imageUrl;
    return () => { image.onload = null; image.onerror = null; };
  }, [item.imageUrl, rotation, crop, filters]);

  const slider = (key: keyof PhotoFilters, label: string, max: number) => (
    <label className={labelCls}>{label}: {filters[key]}
      <input type="range" min={0} max={max} value={filters[key]}
        aria-label={label} className="mt-1 min-h-11 w-full"
        onChange={(e) => setFilters((f) => ({ ...f, [key]: Number(e.target.value) }))} />
    </label>
  );

  return (
    <div className="mt-3">
      {failed && <p className="text-sm text-destructive" role="alert">{t("beta5.mediaEditorError")}</p>}
      <canvas hidden={failed} ref={canvasRef} className="max-h-96 w-full rounded-2xl border border-border object-contain" />
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <Button type="button" variant="outline" className="min-h-11 rounded-full font-semibold"
          onClick={() => setRotation((r) => (r + 90) % 360)}>
          <RotateCw className="size-4" aria-hidden="true" /> {t("beta5.mediaRotate")}
        </Button>
        <label className={labelCls}>{t("beta5.mediaCrop")}
          <Select value={crop} onChange={(e) => setCrop(e.target.value as CropRatio)} className={inputCls}>
            <option value="free">{t("beta5.mediaCropFree")}</option>
            <option value="1:1">{t("beta5.mediaCropSquare")}</option>
            <option value="16:9">{t("beta5.mediaCropWide")}</option>
            <option value="4:5">{t("beta5.mediaCropPortrait")}</option>
          </Select>
        </label>
        <Button type="button" className="min-h-11 rounded-full font-semibold" disabled={failed || !ready}
          onClick={() => {
            const canvas = canvasRef.current;
            if (!canvas) return;
            try {
              const anchor = document.createElement("a");
              anchor.href = canvas.toDataURL("image/png");
              anchor.download = "incommon-photo.png";
              anchor.click();
            } catch {
              setFailed(true);
            }
          }}>
          <Download className="size-4" aria-hidden="true" /> {t("beta5.mediaDownload")}
        </Button>
      </div>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        {slider("brightness", t("beta5.mediaBrightness"), 200)}
        {slider("contrast", t("beta5.mediaContrast"), 200)}
        {slider("saturation", t("beta5.mediaSaturation"), 200)}
        {slider("grayscale", t("beta5.mediaGrayscale"), 100)}
        {slider("sepia", t("beta5.mediaSepia"), 100)}
      </div>
    </div>
  );
}

function GalleryOrder({ item }: { item: MediaItem }) {
  const { t, tError } = useI18n();
  const queryClient = useQueryClient();
  const [order, setOrder] = useState<string[]>(item.gallery);
  useEffect(() => { setOrder(item.gallery); }, [item.gallery]);
  const reorder = useMutation(trpc.beta5.mediaReorderGallery.mutationOptions({
    onSuccess: () => {
      toast.success(t("beta5.mediaOrderSaved"));
      void queryClient.invalidateQueries();
    },
    onError: (error) => toast.error(tError(error as never)),
  }));
  if (!item.mine || order.length < 2) return null;
  const move = (index: number, delta: number) => {
    const next = [...order];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target]!, next[index]!];
    setOrder(next);
  };
  return (
    <div className="mt-3">
      <h3 className="text-sm font-semibold">{t("beta5.mediaReorder")}</h3>
      <ul className="mt-2 flex flex-wrap gap-2">
        {order.map((url, index) => (
          <li key={`${url}-${index}`} className="w-24">
            <img src={url} alt="" loading="lazy" className="aspect-square w-full rounded-2xl object-cover" />
            <div className="mt-1 flex gap-1">
              <Button type="button" size="sm" variant="outline" className="min-h-11 flex-1 rounded-full font-semibold"
                aria-label={`${t("beta5.mediaMoveLeft")} ${index + 1}`}
                disabled={index === 0} onClick={() => move(index, -1)}>←</Button>
              <Button type="button" size="sm" variant="outline" className="min-h-11 flex-1 rounded-full font-semibold"
                aria-label={`${t("beta5.mediaMoveRight")} ${index + 1}`}
                disabled={index === order.length - 1} onClick={() => move(index, 1)}>→</Button>
            </div>
          </li>
        ))}
      </ul>
      <Button type="button" className="mt-2 min-h-11 rounded-full font-semibold" disabled={reorder.isPending}
        onClick={() => reorder.mutate({ postId: item.id, urls: order })}>
        {t("common.save")}
      </Button>
    </div>
  );
}

/** The form accepts absolute HTTPS media URLs, not markup or local/active
 * URL schemes. Keep the parsed URL and assign using native media properties. */
function mediaUrl(value: string): URL | null {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || !url.hostname || url.username || url.password) return null;
    return url;
  } catch { return null; }
}

export function RemoteVideoPlayer({preferencesReady, autoplay, dataSaver, videoSpeed, captions, setVideoSpeed}: {
  preferencesReady: boolean; autoplay: "never" | "muted" | "always"; dataSaver: boolean;
  videoSpeed: number; captions: boolean; setVideoSpeed: (speed:number)=>void;
}) {
  const {t,language}=useI18n();
  const copy=creatorDeskCopy(language);
  const [videoUrl,setVideoUrl]=useState("");
  const [captionsUrl,setCaptionsUrl]=useState("");
  const [loadedMedia,setLoadedMedia]=useState<{video:URL;captions:URL|null}|null>(null);
  const [invalid,setInvalid]=useState(false);
  const videoRef=useRef<HTMLVideoElement>(null);
  const trackRef=useRef<HTMLTrackElement>(null);
  function load() {
    const video=mediaUrl(videoUrl), track=captionsUrl.trim()?mediaUrl(captionsUrl):null;
    if(!video || (captionsUrl.trim()&&!track)) {setLoadedMedia(null);setInvalid(true);return;}
    setInvalid(false);setLoadedMedia({video,captions:track});
  }
  useEffect(()=>{
    const video=videoRef.current, track=trackRef.current;
    if(!loadedMedia||!video)return;
    // Native media/track URL assignment cannot interpret DOM text as HTML.
    video.src=loadedMedia.video.href;
    if(track && loadedMedia.captions)track.src=loadedMedia.captions.href;
    return ()=>{track?.removeAttribute("src");video.removeAttribute("src");};
  },[loadedMedia]);
  useEffect(()=>{
    if(videoRef.current)videoRef.current.playbackRate=videoSpeed;
  },[videoSpeed,loadedMedia]);
  return <details className={`creator-player ${panelCls}`}><summary>{copy.player}</summary>
        <form className="mt-3 flex flex-wrap items-end gap-2"
          onSubmit={e=>{e.preventDefault();load();}}>
          <label className={`${labelCls} min-w-0 basis-56 grow`}>{t("beta5.mediaVideoUrl")}
            <input type="url" value={videoUrl} onChange={(e) => setVideoUrl(e.target.value)}
              placeholder="https://…" className={inputCls} />
          </label>
          <label className={`${labelCls} min-w-0 basis-56 grow`}>{t("beta5.mediaCaptionsUrl")}
            <input type="url" value={captionsUrl} onChange={(e) => setCaptionsUrl(e.target.value)}
              placeholder="https://…/captions.vtt" className={inputCls} />
          </label>
          <Button type="submit" className="min-h-11 rounded-full font-semibold" disabled={!videoUrl.trim()}>
            {t("beta5.mediaVideoLoad")}
          </Button>
        </form>
        {invalid && <p role="alert" className="mt-2 text-sm text-destructive">{mediaHttpsCopy(language)}</p>}
        {loadedMedia && (
          <div className="mt-4">
            <video
              ref={videoRef}
              crossOrigin={loadedMedia.captions ? "anonymous" : undefined}
              controls
              playsInline
              autoPlay={preferencesReady && autoplay !== "never" && !dataSaver}
              muted={autoplay === "muted"}
              preload={!preferencesReady || dataSaver ? "none" : "metadata"}
              className="w-full rounded-2xl bg-black"
              onLoadedMetadata={(e) => { e.currentTarget.playbackRate = videoSpeed; }}
            >
              {loadedMedia.captions && (
                <track ref={trackRef} kind="captions" default={captions} />
              )}
            </video>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <label className="flex min-h-11 items-center gap-2 text-sm">
                {t("beta5.mediaVideoSpeed")}
                <Select value={videoSpeed} aria-label={t("beta5.mediaVideoSpeed")}
                  className="min-h-11 w-auto rounded-xl border border-border bg-card px-2"
                  onChange={(e) => setVideoSpeed(Number(e.target.value))}>
                  {[0.5, 0.75, 1, 1.25, 1.5, 2].map((speed) => (
                    <option key={speed} value={speed}>{speed}×</option>
                  ))}
                </Select>
              </label>
              <Button type="button" variant="outline" className="min-h-11 rounded-full font-semibold"
                onClick={() => {
                  const video = videoRef.current as (HTMLVideoElement & {
                    requestPictureInPicture?: () => Promise<unknown>;
                  }) | null;
                  void video?.requestPictureInPicture?.().catch(() => undefined);
                }}>
                <PictureInPicture2 className="size-4" aria-hidden="true" /> {t("beta5.mediaPip")}
              </Button>
            </div>
          </div>
        )}
      </details>;
}

export function MediaCenter() {
  const { t, tError, language } = useI18n();
  const copy = creatorDeskCopy(language);
  const queryClient = useQueryClient();
  const [scope, setScope] = useState<"mine" | "all">("all");
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const [editId, setEditId] = useState<string | null>(null);

  const library = useQuery(trpc.beta5.mediaLibrary.queryOptions({ scope }));
  const prefs = useQuery(trpc.beta5.mediaPrefs.queryOptions());
  const [autoplay, setAutoplay] = useState<"never" | "muted" | "always">("muted");
  const [dataSaver, setDataSaver] = useState(false);
  const [videoSpeed, setVideoSpeed] = useState(1);
  const [captions, setCaptions] = useState(true);
  useEffect(() => {
    if (!prefs.data) return;
    setAutoplay(prefs.data.autoplay);
    setDataSaver(prefs.data.dataSaver);
    setVideoSpeed(prefs.data.videoSpeed);
    setCaptions(prefs.data.captions);
  }, [prefs.data]);

  const savePrefs = useMutation(trpc.beta5.mediaSavePrefs.mutationOptions({
    onSuccess: () => {
      toast.success(t("beta5.mediaPrefsSaved"));
      void queryClient.invalidateQueries();
    },
    onError: (error) => toast.error(tError(error as never)),
  }));

  const items = (library.isSuccess ? library.data : []) as MediaItem[];
  const slides = items.flatMap(item => Array.from(new Set([item.imageUrl, ...item.gallery])).map(url =>
    ({...item, imageUrl: url, imageAlt: url === item.imageUrl ? item.imageAlt : null, key: JSON.stringify([item.id, url])})));
  const index = slides.findIndex(slide => slide.key === previewKey);
  const selected = items.find(item => item.id === editId);
  const preferencesReady = prefs.isSuccess && !!prefs.data;

  return (
    <div className="space-y-6">
      <section className={panelCls} aria-label={t("beta5.mediaTitle")}>
        <div className="flex flex-wrap gap-1" role="group" aria-label={t("beta5.mediaTitle")}>
          {([["all", t("beta5.mediaAll")], ["mine", t("beta5.mediaMine")]] as const).map(([id, label]) => (
            <button key={id} type="button" aria-pressed={scope === id}
              onClick={() => {setScope(id);setPreviewKey(null);setEditId(null);}}
              className={`min-h-11 cursor-pointer rounded-full border px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring ${scope === id ? "border-primary bg-primary/10 font-semibold text-primary-text" : "border-border bg-card text-muted-foreground"}`}>
              {label}
            </button>
          ))}
        </div>
        {library.isPending ? <LoadingLine /> : library.isError ? <div className="mt-3"><ErrorLine /></div>
          : items.length === 0 ? <div className="mt-3"><EmptyBox>{t("beta5.mediaEmpty")}</EmptyBox></div>
          : (
            <ul className="creator-contact-sheet mt-4">
              {items.map((item) => (
                <li key={item.id}>
                  <button type="button" onClick={() => setPreviewKey(JSON.stringify([item.id,item.imageUrl]))}
                    className="block w-full cursor-pointer focus-visible:outline-2 focus-visible:outline-ring"
                    aria-label={item.imageAlt || item.content || `${t("chat.previewPhoto")} · ${item.author.name}`}>
                    <img src={item.imageUrl} alt={item.imageAlt ?? ""} loading="lazy"
                      className="block" />
                  </button>
                  <p className="creator-photo-caption flex min-w-0 flex-wrap items-center justify-between text-xs text-muted-foreground">
                    <span className="truncate">{item.author.name}</span>
                    <button type="button" className="inline-grid size-11 shrink-0 place-items-center rounded-lg hover:bg-muted" aria-pressed={editId === item.id}
                      aria-label={`${t("beta5.mediaEditor")} · ${item.author.name}`} onClick={() => setEditId(current => current === item.id ? null : item.id)}>
                      <Pencil aria-hidden="true" size={16}/>
                    </button>
                    <Link to="/posts/$postId" params={{ postId: item.id }}
                      className="inline-flex min-h-11 min-w-0 items-center font-medium break-words text-primary-text underline-offset-4 hover:underline">
                      {t("beta5.mediaOpenPost")}
                    </Link>
                  </p>
                </li>
              ))}
            </ul>
          )}
        {selected && (
          <div className="mt-6 border-t border-border pt-4">
            <h2 className="text-[17px] leading-6 font-semibold">{t("beta5.mediaEditor")}</h2>
            <PhotoEditor key={selected.id} item={selected} />
            <GalleryOrder item={selected} />
          </div>
        )}
      </section>

      <LocalFilePreview />

      <RemoteVideoPlayer preferencesReady={preferencesReady} autoplay={autoplay} dataSaver={dataSaver}
        videoSpeed={videoSpeed} captions={captions} setVideoSpeed={setVideoSpeed}/>

      <details className={`creator-player ${panelCls}`}><summary>{copy.playback}</summary>
      {prefs.isPending ? <LoadingLine/> : !preferencesReady ? <ErrorLine/> : <form className="mt-3"
        onSubmit={(e) => {
          e.preventDefault();
          savePrefs.mutate({ autoplay, dataSaver, videoSpeed, captions });
        }}>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={labelCls}>{t("beta5.mediaAutoplay")}
            <Select value={autoplay} onChange={(e) => setAutoplay(e.target.value as typeof autoplay)} className={inputCls}>
              <option value="never">{t("beta5.mediaAutoplayNever")}</option>
              <option value="muted">{t("beta5.mediaAutoplayMuted")}</option>
              <option value="always">{t("beta5.mediaAutoplayAlways")}</option>
            </Select>
          </label>
          <label className={labelCls}>{t("beta5.mediaVideoSpeed")}
            <Select value={videoSpeed} onChange={(e) => setVideoSpeed(Number(e.target.value))} className={inputCls}>
              {[0.5, 0.75, 1, 1.25, 1.5, 2].map((speed) => (
                <option key={speed} value={speed}>{speed}×</option>
              ))}
            </Select>
          </label>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={dataSaver} onChange={(e) => setDataSaver(e.target.checked)} className="size-4 accent-primary" />
            {t("beta5.mediaDataSaver")}
          </label>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={captions} onChange={(e) => setCaptions(e.target.checked)} className="size-4 accent-primary" />
            {t("beta5.mediaCaptions")}
          </label>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">{t("beta5.mediaDataSaverBody")}</p>
        <Button type="submit" className="mt-3 min-h-11 rounded-full font-semibold" disabled={savePrefs.isPending}>
          {savePrefs.isPending ? t("common.saving") : t("common.save")}
        </Button>
      </form>}
      </details>

      {index >= 0 && (
        <Lightbox items={slides} index={index}
          onClose={() => setPreviewKey(null)} onIndex={next => setPreviewKey(slides[next]?.key ?? null)} />
      )}
    </div>
  );
}
