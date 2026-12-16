import { Button } from "@blabber/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { ImagePlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useI18n } from "@/lib/i18n";
import { compressImage, validateImageFile } from "@/lib/upload";
import { trpc, trpcClient } from "@/utils/trpc";

const types = ["image/jpeg", "image/png", "image/webp"] as const;
export type PendingImage = {
  authorId: string;
  parentId: string;
  mime: typeof types[number];
  base64: string;
  alt: string;
};

// No presign, persistent draft, or network call for image selection.
async function prepare(file: File) {
  validateImageFile(file);
  if (!types.some(type => type === file.type)) throw new Error();
  const prepared = await compressImage(file, "story");
  const mime = types.find(type => type === prepared.type);
  if (!mime || prepared.size > 512 * 1024) throw new Error();
  const base64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]!);
    reader.onerror = reader.onabort = () => reject(new Error());
    reader.readAsDataURL(prepared);
  });
  return { mime, base64 };
}

export function ReplyImagePicker({ authorId, parentId, image, setImage, busy, setBusy, setError }: {
  authorId: string;
  parentId: string;
  image: PendingImage | null;
  setImage: (value: PendingImage | null) => void;
  busy: boolean;
  setBusy: (value: boolean) => void;
  setError: (message: string | null) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const available = useQuery(trpc.post.replyImagesAvailable.queryOptions(undefined, { enabled: open }));
  const generation = useRef(0);
  useEffect(() => () => { generation.current++; }, []);

  async function choose(file: File) {
    const current = ++generation.current;
    setError(null);
    setBusy(true);
    try {
      const prepared = await prepare(file);
      if (current === generation.current) setImage({ ...prepared, authorId, parentId, alt: "" });
    } catch {
      if (current === generation.current) setError("composer.replyMediaInvalid");
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }

  return (
    <section className="space-y-2">
      {image ? (
        <fieldset className="space-y-2">
          <img className="max-h-44 max-w-full rounded-xl object-contain" src={`data:${image.mime};base64,${image.base64}`} alt={image.alt} />
          <label className="block text-sm">{t("composer.altText")}
            <input className="mt-1 block min-h-11 w-full rounded-xl border border-border bg-background px-3" required maxLength={300}
              placeholder={t("composer.altPlaceholder")} value={image.alt} onChange={event => setImage({ ...image, alt: event.target.value })} />
          </label>
          <Button type="button" variant="outline" onClick={() => { setImage(null); setOpen(false); setError(null); }}>
            {t("upload.removeImage")}
          </Button>
        </fieldset>
      ) : (
        <>
          <Button type="button" variant="ghost" disabled={busy} aria-expanded={open} onClick={() => setOpen(!open)}>
            <ImagePlus aria-hidden="true" />{t("composer.replyMediaAdd")}
          </Button>
          {open && (available.isPending || busy
            ? <p role="status">{t("common.loading")}</p>
            : available.data === true
              ? <input className="block min-h-11 max-w-full text-sm" type="file" accept={types.join(",")} aria-label={t("composer.replyMediaAdd")}
                  onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void choose(file); }} />
              : <p role="status">{t("composer.replyMediaUnavailable")}</p>)}
        </>
      )}
      {(image || (open && available.data === true)) && <p className="text-sm text-muted-foreground">{t("composer.replyMediaHint")}</p>}
    </section>
  );
}

// Request on explicit reveal, not as a feed preview. Do not retain bytes or
// alt text in the shared query/mutation cache. Each reopen rechecks access.
export function ReplyImage({ id, viewerId }: { id: string; viewerId: string }) {
  const { t, tError } = useI18n();
  const [open, setOpen] = useState(false);
  const [image, setImage] = useState<{ src: string; alt: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    let active = true;
    let url: string | undefined;
    function close() { setOpen(false); setImage(null); }
    function onVisibilityChange() { if (document.hidden) close(); }
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", close);
    void trpcClient.post.readReplyImage.mutate({ id, viewerId }).then(({ base64, alt }) => {
      if (!active) return;
      const bytes = Uint8Array.from(atob(base64), ch => ch.charCodeAt(0));
      url = URL.createObjectURL(new Blob([bytes], { type: "image/webp" }));
      setImage({ src: url, alt });
    }).catch(err => {
      if (active) { setError(tError(err, "post.replyMediaMissing")); close(); }
    });
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", close);
      if (url) URL.revokeObjectURL(url);
    };
  }, [open, id, viewerId, tError]);

  return (
    <section className="mt-2 space-y-2">
      <Button type="button" variant="outline" aria-expanded={open}
        onClick={event => { event.stopPropagation(); setImage(null); setError(null); setOpen(!open); }}>
        {open ? t("common.close") : t("post.replyMediaShow")}
      </Button>
      {open && (image
        ? <img className="max-h-96 max-w-full rounded-xl object-contain" src={image.src} alt={image.alt} />
        : <p role="status">{t("common.loading")}</p>)}
      {error && <p role="status">{error}</p>}
    </section>
  );
}
