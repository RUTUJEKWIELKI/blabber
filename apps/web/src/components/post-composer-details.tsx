import { Button, IconButton, buttonVariants } from "@blabber/ui/components/button";
import { Input } from "@blabber/ui/components/input";
import { Select } from "@blabber/ui/components/select";
import { cn } from "@blabber/ui/lib/utils";
import { BarChart3, CalendarClock, Images, Plus, SlidersHorizontal, X } from "lucide-react";
import { useLayoutEffect, useRef, type Dispatch, type SetStateAction } from "react";

import { FEED_LANGUAGES, type FeedLanguage } from "@blabber/api/lib/feed-languages";
import { previewFeedPreferences } from "@/lib/feed-preview";
import { LANGUAGE_NAMES, useI18n } from "@/lib/i18n";
import { IMAGE_ACCEPT, uploadErrorKey, uploadImage, validateImageFile } from "@/lib/upload";
import { ImageUploadButton } from "./image-upload-button";
import type { ComposerMode } from "./post-composer";

type Visibility = "public" | "friends" | "closeFriends" | "list" | "onlyMe";
type ReplyPolicy = "everyone" | "following" | "friends" | "nobody";
type QuotePolicy = "everyone" | "nobody";

type OptionsProps = {
  mode: ComposerMode;
  hasQuote: boolean;
  optionsPanelId: string;
  visibility: Visibility;
  uploadingImage: boolean;
  setVisibility: (value: Visibility) => void;
  friendsListId: string;
  setFriendsListId: (id: string) => void;
  friendLists: ReadonlyArray<{ id: string; name: string }>;
  replyPolicy: ReplyPolicy;
  setReplyPolicy: (value: ReplyPolicy) => void;
  quotePolicy: QuotePolicy;
  setQuotePolicy: (value: QuotePolicy) => void;
  language?: FeedLanguage;
  setLanguage: (value: FeedLanguage | undefined) => void;
  spoiler: boolean;
  setSpoiler: (value: boolean) => void;
  contentWarning: string;
  setContentWarning: (value: string) => void;
  schedule: string;
  setSchedule: (value: string) => void;
};

type PollProps = {
  pollOptions: string[];
  setPollOptions: (options: string[]) => void;
};

type MediaProps = {
  mode: ComposerMode;
  uploadingImage: boolean;
  setUploadingImage: (value: boolean) => void;
  handleImageFile: (file: File) => void;
  imageUrl: string;
  setImageUrl: (url: string) => void;
  imageAlt: string;
  setImageAlt: (alt: string) => void;
  gallery: string[];
  setGallery: Dispatch<SetStateAction<string[]>>;
  setError: (message: string | null) => void;
};

type DetailsProps = OptionsProps & PollProps & MediaProps & {
  optionsOpen: boolean;
  showPoll: boolean;
  showImage: boolean;
  mediaRestricted: boolean;
};

// The composer owns the draft. A collapsed panel or a temporary switch to
// another mode must never reset controls the user has already filled in.
export function PostComposerDetails(props: DetailsProps) {
  const { t } = useI18n();
  return (
    <>
      {props.optionsOpen && <PostOptions {...props} />}
      {props.showPoll && props.mode === "post" && <PollEditor {...props} />}
      {props.showImage && (props.mediaRestricted
        ? <p role="status" className="text-sm text-muted-foreground">{t("composer.publicImagesOnly")}</p>
        : <ImageEditor {...props} />)}
    </>
  );
}

const panel = "mt-3 min-w-0 space-y-3 rounded-xl border border-border bg-muted/40 p-3";
const heading = "flex min-w-0 items-center gap-2 text-sm font-semibold [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-primary-text";
const field = "grid min-w-0 gap-1.5 text-sm font-medium [&_input]:font-normal [&_button]:font-normal";
const row = "flex flex-wrap items-end gap-3";
const column = "min-w-0 flex-1 basis-44";

function PostOptions(props: OptionsProps) {
  const { t } = useI18n();
  const scheduleInput = useRef<HTMLInputElement>(null);
  return (
    <section id={props.optionsPanelId} role="group" aria-label={t("composer.options")} className={panel}>
      <h3 className={heading}><SlidersHorizontal aria-hidden="true" />{t("composer.options")}</h3>
      {previewFeedPreferences() && (
        <label className={field}>{t("feedPrefs.postLanguage")}
          <Select aria-label={t("feedPrefs.postLanguage")} value={props.language ?? ""}
            onValueChange={value => props.setLanguage(FEED_LANGUAGES.find(item => item === value))}
            options={[{ value: "", label: t("feedPrefs.unspecified") }, ...FEED_LANGUAGES.map(item => ({ value: item, label: LANGUAGE_NAMES[item] }))]} />
        </label>
      )}
      {!props.hasQuote && (
        <>
          <fieldset className={row}>
            <label className={cn(field, column)}>
              {t("social.visibility")}
              <Select
                id={`${props.optionsPanelId}-visibility`}
                aria-label={t("social.visibility")}
                disabled={props.uploadingImage}
                value={props.visibility}
                onValueChange={(value) => props.setVisibility(value as Visibility)}
                options={[
                  { value: "public", label: t("social.visibilityPublic") },
                  { value: "friends", label: t("social.visibilityFriends") },
                  { value: "closeFriends", label: t("social.visibilityCloseFriends") },
                  { value: "list", label: t("social.visibilityList") },
                  { value: "onlyMe", label: t("social.visibilityOnlyMe") },
                ]}
              />
            </label>
            {props.visibility === "list" && (
              <label className={cn(field, column)}>
                {t("social.visibilityPickList")}
                <Select
                  required
                  aria-label={t("social.visibilityPickList")}
                  value={props.friendsListId}
                  onValueChange={props.setFriendsListId}
                  placeholder={t("social.visibilityPickList")}
                  options={[
                    { value: "", label: t("social.visibilityPickList") },
                    ...props.friendLists.map(({ id, name }) => ({ value: id, label: name })),
                  ]}
                />
              </label>
            )}
          </fieldset>
          <fieldset className={row}>
            <label className={cn(field, column)}>
              {t("social.replyPolicy")}
              <Select
                aria-label={t("social.replyPolicy")}
                value={props.replyPolicy}
                onValueChange={(value) => props.setReplyPolicy(value as ReplyPolicy)}
                options={[
                  { value: "everyone", label: t("social.policyEveryone") },
                  { value: "following", label: t("social.policyFollowing") },
                  { value: "friends", label: t("social.policyFriends") },
                  { value: "nobody", label: t("social.policyNobody") },
                ]}
              />
            </label>
            <label className={cn(field, column)}>
              {t("social.quotePolicy")}
              <Select
                aria-label={t("social.quotePolicy")}
                value={props.quotePolicy}
                onValueChange={(value) => props.setQuotePolicy(value as QuotePolicy)}
                options={[
                  { value: "everyone", label: t("social.policyEveryone") },
                  { value: "nobody", label: t("social.policyNobody") },
                ]}
              />
            </label>
          </fieldset>
          <fieldset className={cn(row, "border-t border-border pt-3")}>
            <label className={cn(field, column)}>
              {t("social.contentWarning")}
              <Input value={props.contentWarning} maxLength={120} onChange={(e) => props.setContentWarning(e.target.value)} placeholder={t("social.contentWarningPlaceholder")} />
            </label>
            <label className={cn(column, "flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium")}>
              <input type="checkbox" checked={props.spoiler} onChange={(e) => props.setSpoiler(e.target.checked)} className="size-5 shrink-0 cursor-pointer accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" />
              {t("social.spoiler")}
            </label>
          </fieldset>
        </>
      )}
      {props.mode === "post" && (
        <fieldset className="flex min-w-0 flex-wrap items-end gap-2 border-t border-border pt-3">
          <label className={cn(field, "min-w-0 flex-1 basis-56")}>
            <strong className={heading}><CalendarClock aria-hidden="true" />{t("composer.schedule")}</strong>
            <Input ref={scheduleInput} type="datetime-local" value={props.schedule} onChange={(e) => props.setSchedule(e.target.value)} aria-label={t("composer.scheduleTime")} className="max-w-full" />
          </label>
          {props.schedule && (
            <Button type="button" variant="ghost" size="sm" onClick={() => { props.setSchedule(""); scheduleInput.current?.focus(); }}>
              <X aria-hidden="true" />{t("common.clear")}
            </Button>
          )}
        </fieldset>
      )}
    </section>
  );
}

function PollEditor({ pollOptions, setPollOptions }: PollProps) {
  const { t } = useI18n();
  const fields = useRef<HTMLOListElement>(null);
  const nextFocus = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (nextFocus.current === null) return;
    fields.current?.querySelectorAll("input")[nextFocus.current]?.focus();
    nextFocus.current = null;
  }, [pollOptions.length]);

  return (
    <section role="group" aria-label={t("composer.poll")} className={panel}>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className={heading}><BarChart3 aria-hidden="true" />{t("composer.poll")}</h3>
        <p className="text-xs text-muted-foreground">{t("composer.pollEnds24")}</p>
      </header>
      <ol ref={fields} className="space-y-2">
        {pollOptions.map((option, index) => {
          const label = t("composer.optionN", { count: index + 1 });
          return (
            <li key={index} className="flex min-w-0 items-center gap-1.5">
              <strong aria-hidden="true" className="min-w-5 text-center text-sm font-medium tabular-nums text-muted-foreground">{index + 1}</strong>
              <Input
                aria-label={label}
                placeholder={label}
                value={option}
                maxLength={80}
                onChange={(event) => setPollOptions(pollOptions.map((previous, i) => i === index ? event.target.value : previous))}
              />
              {pollOptions.length > 2 && (
                <IconButton
                  type="button"
                  label={`${t("common.delete")}: ${label}`}
                  variant="ghost"
                  className="text-muted-foreground hover:text-destructive"
                  onClick={() => {
                    nextFocus.current = Math.min(index, pollOptions.length - 2);
                    setPollOptions(pollOptions.filter((_, i) => i !== index));
                  }}
                >
                  <X aria-hidden="true" />
                </IconButton>
              )}
            </li>
          );
        })}
      </ol>
      {pollOptions.length < 4 && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-full rounded-(--radius-control) border-dashed bg-transparent text-primary-text"
          onClick={() => {
            nextFocus.current = pollOptions.length;
            setPollOptions([...pollOptions, ""]);
          }}
        >
          <Plus aria-hidden="true" />{t("composer.addOption")}
        </Button>
      )}
    </section>
  );
}

const MAX_GALLERY = 8;
const removeButton = "absolute top-1 right-1 bg-background/90 text-foreground shadow-sm hover:bg-background hover:text-destructive";

function ImageEditor({
  mode, uploadingImage, setUploadingImage, handleImageFile, imageUrl, setImageUrl,
  imageAlt, setImageAlt, gallery, setGallery, setError,
}: MediaProps) {
  const { t } = useI18n();
  const imageInput = useRef<HTMLInputElement>(null);
  const galleryInput = useRef<HTMLInputElement>(null);
  const galleryList = useRef<HTMLUListElement>(null);
  const focusPhoto = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (focusPhoto.current === null) return;
    const next = galleryList.current?.querySelectorAll("button")[focusPhoto.current];
    (next ?? galleryInput.current)?.focus();
    focusPhoto.current = null;
  }, [gallery.length]);

  const primary = mode !== "thread" && !gallery.length;
  const separateDraftImage = mode === "post" && gallery.length > 0 && imageUrl && !gallery.includes(imageUrl);
  // A post card renders a gallery *instead of* a standalone image. Keep the
  // chosen photo and its alt in slot one when starting a gallery.
  const firstPhoto = primary ? imageUrl.trim() : "";
  const availableSlots = MAX_GALLERY - gallery.length - (firstPhoto ? 1 : 0);
  const picker = "h-auto min-w-0 flex-1 basis-44 rounded-(--radius-control) bg-card px-3 py-2 text-primary-text";

  async function addPhotos(files: File[]) {
    if (!files.length || uploadingImage) return;
    setUploadingImage(true);
    setError(null);
    try {
      // Validate the whole batch before starting network work for any file.
      files.forEach(validateImageFile);
      const urls = firstPhoto ? [firstPhoto] : [];
      for (const file of files) urls.push(await uploadImage(file, "publicPost"));
      setGallery((rows) => [...rows, ...urls].slice(0, MAX_GALLERY));
      if ((primary || !imageUrl) && urls[0]) setImageUrl(urls[0]);
    } catch (error) {
      setError(uploadErrorKey(error) ?? (error instanceof Error ? error.message : "upload.failed"));
    } finally {
      setUploadingImage(false);
    }
  }

  function removePhoto(index: number) {
    const remaining = gallery.filter((_, i) => i !== index);
    focusPhoto.current = Math.min(index, remaining.length - 1);
    setGallery(remaining);
    // The first gallery image can also be the primary image in the draft.
    // Don't retain a deleted attachment or transfer its alt text to another.
    if (!imageUrl || gallery[index] === imageUrl) setImageUrl(remaining[0] ?? "");
    if (index === 0) setImageAlt("");
  }

  return (
    <section role="group" aria-label={t("composer.image")} className={panel}>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className={heading}><Images aria-hidden="true" />{t("composer.image")}</h3>
        <p role="status" className="text-xs tabular-nums text-muted-foreground">
          {uploadingImage ? t("upload.uploading") : t("social.galleryHint", { count: gallery.length })}
        </p>
      </header>
      <p className="text-xs leading-relaxed text-muted-foreground">{t("composer.publicUploadHint")}</p>
      <fieldset className="flex min-w-0 flex-wrap gap-2">
        {primary && <ImageUploadButton label={t("upload.chooseImage")} uploading={uploadingImage} onFile={handleImageFile} className={picker} />}
        <label className={cn(buttonVariants({ variant: "outline", size: "sm" }), picker, "cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60")}>
          <Plus aria-hidden="true" />{t("social.galleryAdd")}
          <input
            ref={galleryInput}
            type="file"
            accept={IMAGE_ACCEPT}
            multiple
            className="sr-only"
            disabled={uploadingImage || availableSlots <= 0}
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []).slice(0, availableSlots);
              event.target.value = "";
              void addPhotos(files);
            }}
          />
        </label>
      </fieldset>
      <p className="text-xs leading-relaxed text-muted-foreground">{t("upload.formatsHint")} {t("upload.dropHint")}</p>
      {gallery.length > 0 && (
        <ul ref={galleryList} className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {gallery.map((url, index) => (
            <li key={`${url}-${index}`} className="relative min-w-0">
              <img src={url} alt={index === 0 && mode === "post" ? imageAlt : ""} referrerPolicy="no-referrer" className="aspect-square w-full rounded-lg border border-border object-cover" />
              <IconButton
                type="button"
                label={`${t("upload.removeImage")} ${index + 1}`}
                variant="ghost"
                disabled={uploadingImage}
                onClick={() => removePhoto(index)}
                className={removeButton}
              >
                <X aria-hidden="true" />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
      {separateDraftImage && (
        <p role="status" className="text-sm font-medium text-destructive">{t("composer.galleryPriority")}</p>
      )}
      {(primary || separateDraftImage) && (
        <label className={field}>
          {t("composer.imageUrl")}
          <Input ref={imageInput} type="url" readOnly={Boolean(separateDraftImage)} disabled={uploadingImage} value={imageUrl} onChange={(e) => setImageUrl(e.target.value)} placeholder="https://example.com/photo.jpg" />
        </label>
      )}
      {(primary || separateDraftImage) && imageUrl && (
        <figure className="relative">
          <img src={imageUrl} alt={separateDraftImage ? "" : imageAlt} referrerPolicy="no-referrer" className="max-h-64 w-full rounded-lg border border-border object-contain" />
          <IconButton
            type="button"
            variant="ghost"
            label={t("upload.removeImage")}
            disabled={uploadingImage}
            onClick={() => {
              setImageUrl(gallery[0] ?? "");
              setImageAlt("");
              (separateDraftImage ? galleryInput : imageInput).current?.focus();
            }}
            className={removeButton}
          >
            <X aria-hidden="true" />
          </IconButton>
        </figure>
      )}
      {mode === "post" && (
        <label className={field}>
          {t("composer.altText")}
          <Input value={imageAlt} maxLength={300} onChange={(e) => setImageAlt(e.target.value)} placeholder={t("composer.altPlaceholder")} />
        </label>
      )}
    </section>
  );
}
