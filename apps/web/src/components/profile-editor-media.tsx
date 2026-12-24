import { Button } from "@blabber/ui/components/button";
import { Cake, Check, Eye, Link2, Lock } from "lucide-react";

import { useState } from "react";
import { toast } from "sonner";
import { ArtworkCropEditor } from "@/components/artwork-crop-editor";
import { uploadErrorKey, validateImageFile } from "@/lib/upload";
import { ImageUploadButton } from "@/components/image-upload-button";
import { BANNER_STYLES, ProfileBanner } from "@/components/profile-banner";
import type { Profile } from "@/components/profile-header";
import { UserAvatar } from "@/components/user-avatar";
import { formatDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { safeHttpUrl } from "@/lib/safe-url";

type Preview = Pick<Profile,
  "name" | "username" | "image" | "bannerStyle" | "bannerUrl" |
  "statusText" | "profileLinks" | "isPrivate" | "birthday"
>;

// This is a draft preview, not the public profile: no owner actions,
// additional network queries or private account details belong here.
function ProfilePreview({ draft }: { draft: Preview }) {
  const { t, language } = useI18n();
  const links = draft.profileLinks?.filter((link) => link.label.trim() && safeHttpUrl(link.url));
  return (
    <figure
      aria-label={t("settings.livePreview")}
      className="@container relative min-w-0 overflow-hidden rounded-2xl border border-border bg-card [overflow-wrap:anywhere]"
    >
      <ProfileBanner bannerUrl={draft.bannerUrl} bannerStyle={draft.bannerStyle} compactFallback />
      <figcaption className="px-4 pb-4">
        <UserAvatar name={draft.name} image={draft.image} size="lg" className="relative mt-3 ring-4 ring-card" />
        <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <Eye aria-hidden="true" className="size-3.5 shrink-0" />
          {t("settings.livePreview")}
        </p>
        <p className="mt-2 text-lg leading-tight font-semibold">{draft.name}</p>
        {draft.username && <p className="text-sm text-muted-foreground">@{draft.username}</p>}
        {draft.statusText && (
          <p className="mt-2 w-fit max-w-full rounded-xl bg-accent px-2.5 py-1 text-sm font-medium text-primary-text">
            {draft.statusText}
          </p>
        )}
        {draft.isPrivate && (
          <p className="mt-2 flex items-center gap-1.5 text-sm text-muted-foreground">
            <Lock aria-hidden="true" className="size-4 shrink-0" />
            {t("common.privateAccount")}
          </p>
        )}
        {draft.birthday && (
          <p className="mt-2 flex items-center gap-1.5 text-sm text-muted-foreground">
            <Cake aria-hidden="true" className="size-4 shrink-0" />
            {t("common.birthday")} {formatDate(new Date(2000, draft.birthday.month - 1, draft.birthday.day), language, { day: "numeric", month: "long" })}
          </p>
        )}
        {links?.length ? (
          <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-sm font-medium text-primary-text">
            {links.map(({ label, url }, index) => (
              <li key={index} className="flex min-w-0 items-center gap-1" title={url}>
                <Link2 aria-hidden="true" className="size-4 shrink-0" /> {label}
              </li>
            ))}
          </ul>
        ) : null}
      </figcaption>
    </figure>
  );
}

export function ProfileEditorMedia({
  draft,
  disabled,
  uploading,
  onFile,
  onRemoveBanner,
  onSelectStyle,
}: {
  draft: Preview;
  disabled: boolean;
  uploading: "avatar" | "banner" | null;
  onFile: (file: File, purpose: "avatar" | "banner") => void;
  onRemoveBanner: () => void;
  onSelectStyle: (key: string) => void;
}) {
  const { t } = useI18n();
  const [selection, setSelection] = useState<{ file: File; kind: "avatar" | "banner" } | null>(null);
  const busy = disabled || uploading !== null;
  function choose(file: File, kind: "avatar" | "banner") {
    if (busy) return;
    try {
      validateImageFile(file);
      setSelection({ file, kind });
    } catch (error) {
      toast.error(t(uploadErrorKey(error) ?? "upload.failed"));
    }
  }
  return (
    <section className="grid min-w-0 items-start gap-4 @2xl:grid-cols-2 @2xl:gap-6">
      {selection && !busy && <ArtworkCropEditor file={selection.file} kind={selection.kind}
        onClose={() => setSelection(null)}
        onApply={file => { setSelection(null); if (!busy) onFile(file, selection.kind); }} />}
      <ProfilePreview draft={draft} />
      <fieldset className="min-w-0 space-y-3">
        <legend className="sr-only">{t("upload.avatar")} · {t("upload.bannerImage")}</legend>
        <p className="flex min-w-0 flex-wrap gap-2">
          <ImageUploadButton
            label={t("upload.changeAvatar")}
            uploading={uploading === "avatar"}
            disabled={busy}
            onFile={(file) => choose(file, "avatar")}
            className="flex-1 basis-44"
          />
          <ImageUploadButton
            label={t("upload.uploadBanner")}
            uploading={uploading === "banner"}
            disabled={busy}
            onFile={(file) => choose(file, "banner")}
            className="flex-1 basis-44"
          />
          {draft.bannerUrl && (
            <Button type="button" variant="ghost" size="sm" className="flex-1 basis-44" disabled={busy} onClick={onRemoveBanner}>
              {t("upload.removeBanner")}
            </Button>
          )}
        </p>
        <p className="text-xs leading-5 text-muted-foreground">{t("upload.formatsHint")}</p>
        <p role="status" className="sr-only">{uploading ? t("upload.uploading") : ""}</p>
        <fieldset className="min-w-0">
          <legend className="mb-2 text-sm font-medium">{t("settings.bannerStyle")}</legend>
          <ul className="grid min-w-0 grid-cols-3 gap-2.5 @sm:grid-cols-6 @2xl:grid-cols-3 @4xl:grid-cols-6">
            {Object.entries(BANNER_STYLES).map(([key, cls], index) => (
              <li key={key}>
                <button
                  type="button"
                  disabled={disabled}
                  aria-pressed={draft.bannerStyle === key}
                  aria-label={t("settings.bannerN", { count: index + 1 })}
                  onClick={() => onSelectStyle(key)}
                  className={`grid h-11 w-full cursor-pointer place-items-center rounded-xl border border-border hover:border-ring focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring aria-pressed:ring-2 aria-pressed:ring-ring aria-pressed:ring-offset-2 aria-pressed:ring-offset-card disabled:cursor-not-allowed ${cls}`}
                >
                  {draft.bannerStyle === key && (
                    <Check aria-hidden="true" strokeWidth={3} className="size-6 rounded-full bg-card p-1 text-primary-text shadow-sm" />
                  )}
                </button>
              </li>
            ))}
          </ul>
        </fieldset>
        {draft.bannerUrl && <p className="text-xs leading-5 text-muted-foreground">{t("upload.bannerOverridesStyle")}</p>}
      </fieldset>
    </section>
  );
}
