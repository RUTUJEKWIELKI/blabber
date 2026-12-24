import { ContentTabs } from "@/components/content-tabs";
import { DeskLead } from "@/components/community-desk/desk";
import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Hourglass, Lock, Mic, Square } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import {
  EmptyBox,
  ErrorLine,
  LoadingLine,
  inputCls,
  labelCls,
  panelCls,
  useInvalidate,
} from "@/components/extras/shared";
import { CreateDisclosure } from "@/components/create-disclosure";
import SocialAppShell from "@/components/social-app-shell";
import { UniqueNotifications, UserPicker, type UniquePerson } from "@/components/unique/shared";
import { formatDate } from "@/lib/format";
import { translate, useI18n } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";
import { uploadToStorage, uploadErrorKey, uploadImage, IMAGE_ACCEPT } from "@/lib/upload";
import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/time-capsule")({
  component: TimeCapsulePage,
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.timeCapsule") }] }),
});

/**
 * Voice note via the chat presign purpose (audio allowlist lives
 * there). The object is private: only its key is sent to the API
 * (reads resolve to a presigned GET); the preview plays the local blob.
 */
async function uploadAudio(blob: Blob): Promise<{ key: string; previewUrl: string }> {
  const contentType = blob.type.split(";")[0] || "audio/webm";
  const { key } = await uploadToStorage(blob, "privateCapsuleAudio", contentType);
  return { key, previewUrl: URL.createObjectURL(blob) };
}

type CapsuleItem = {
  id: string;
  title: string;
  body: string | null;
  mediaUrls: string[];
  audioUrl: string | null;
  opensAt: string;
  isOpen: boolean;
  isAuthor: boolean;
  seen: boolean;
  author: UniquePerson | null;
  recipients: Array<UniquePerson | null>;
};

function CapsuleCard({ capsule }: { capsule: CapsuleItem }) {
  const { t, tError, language } = useI18n();
  const invalidate = useInvalidate();
  const onError = (error: unknown) => toast.error(tError(error as never));
  const remove = useMutation(
    trpc.unique.deleteCapsule.mutationOptions({
      onSuccess: async () => {
        toast.success(t("unique.capsuleDeleted"));
        await invalidate();
      },
      onError,
    }),
  );
  const markSeen = useMutation(
    trpc.unique.markCapsuleSeen.mutationOptions({
      onSuccess: () => void invalidate(),
      onError,
    }),
  );
  const opensLabel = formatDate(capsule.opensAt, language, {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  return (
    <li className={panelCls}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="flex items-center gap-2 text-[17px] leading-6 font-semibold">
          {capsule.isOpen ? (
            <Hourglass className="size-5 text-primary-text" aria-hidden="true" />
          ) : (
            <Lock className="size-5 text-muted-foreground" aria-hidden="true" />
          )}
          {capsule.title}
        </h3>
        <span className="text-xs font-medium text-muted-foreground">
          {capsule.isOpen
            ? t("unique.capsuleOpened")
            : `${t("unique.capsuleSealed")} · ${t("unique.capsuleOpensOn", { date: opensLabel })}`}
        </span>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">
        {capsule.author && t("unique.capsuleFrom", { name: capsule.author.name })} ·{" "}
        {t("unique.capsuleTo", {
          list: capsule.recipients.map((r) => r?.name ?? "").filter(Boolean).join(", "),
        })}
      </p>
      {capsule.isOpen && capsule.body !== null ? (
        <>
          <p className="mt-3 whitespace-pre-wrap text-sm leading-6">{capsule.body}</p>
          {capsule.mediaUrls.length > 0 && (
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {capsule.mediaUrls.map((url, index) => (
                <img
                  key={`${url}-${index}`}
                  src={url}
                  alt=""
                  className="aspect-square w-full rounded-xl border border-border object-cover"
                  loading="lazy"
                />
              ))}
            </div>
          )}
          {capsule.audioUrl && (
            <audio controls src={capsule.audioUrl} className="mt-3 w-full" preload="metadata" />
          )}
          {!capsule.isAuthor && !capsule.seen && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="mt-3 min-h-11 rounded-full font-semibold"
              disabled={markSeen.isPending}
              onClick={() => markSeen.mutate({ capsuleId: capsule.id })}
            >
              {t("unique.capsuleMarkSeen")}
            </Button>
          )}
        </>
      ) : (
        <p className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
          <Lock className="size-4" aria-hidden="true" />
          {t("unique.capsuleOpensOn", { date: opensLabel })}
        </p>
      )}
      {capsule.isAuthor && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="mt-2 min-h-11 text-destructive rounded-full font-semibold"
          disabled={remove.isPending}
          onClick={() => remove.mutate({ capsuleId: capsule.id })}
        >
          {t("unique.capsuleDelete")}
        </Button>
      )}
    </li>
  );
}

function TimeCapsulePage() {
  const { t, tError } = useI18n();
  const { session } = Route.useRouteContext();
  const user = session.data!.user;
  const invalidate = useInvalidate();
  const [mailbox, setMailbox] = useState<"received" | "sent">("received");
  const capsules = useQuery(trpc.unique.myCapsules.queryOptions());

  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [opensAt, setOpensAt] = useState("");
  const [recipients, setRecipients] = useState<UniquePerson[]>([]);
  const [toSelf, setToSelf] = useState(false);
  const [mediaUrls, setMediaUrls] = useState<string[]>([]);
  const [audioKey, setAudioKey] = useState<string | null>(null);
  const [audioPreview, setAudioPreview] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [recording, setRecording] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const onError = (error: unknown) => {
    const key = uploadErrorKey(error);
    toast.error(key ? t(key) : tError(error as never));
  };
  const create = useMutation(
    trpc.unique.createCapsule.mutationOptions({
      onSuccess: async () => {
        setTitle("");
        setBody("");
        setOpensAt("");
        setRecipients([]);
        setToSelf(false);
        setMediaUrls([]);
        setAudioKey(null);
        setAudioPreview(null);
        toast.success(t("unique.capsuleCreated"));
        await invalidate();
      },
      onError,
    }),
  );

  async function onPhoto(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    try {
      const url = await uploadImage(file, "post");
      setMediaUrls((prev) => [...prev, url].slice(0, 10));
    } catch (error) {
      onError(error);
    } finally {
      setUploading(false);
    }
  }

  async function toggleRecording() {
    if (recording) {
      recorderRef.current?.stop();
      return;
    }
    if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      toast.error(t("unique.capsuleAudioUnsupported"));
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        setRecording(false);
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        setUploading(true);
        uploadAudio(blob)
          .then(({ key, previewUrl }) => {
            setAudioKey(key);
            setAudioPreview(previewUrl);
          })
          .catch(onError)
          .finally(() => setUploading(false));
      };
      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch (error) {
      onError(error);
    }
  }

  const recipientIds = [
    ...recipients.map((r) => r.id),
    ...(toSelf ? [user.id] : []),
  ];

  return (
    <SocialAppShell activePage="explore">
      <section className="cd-page">
        <DeskLead area="capsule" title={t("unique.capsuleTitle")} description={t("unique.capsuleSubtitle")} />
        <UniqueNotifications />

        <CreateDisclosure label={t("unique.capsuleCreate")} className="mt-6" panelClassName="mt-4">
        <form
          className={`${panelCls} space-y-3`}
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate({
              title: title.trim(),
              body: body.trim(),
              mediaUrls,
              audioKey: audioKey ?? undefined,
              recipientIds,
              opensAt: new Date(opensAt).toISOString(),
            });
          }}
        >
          <label className={labelCls}>
            {t("unique.capsuleTitleLabel")}
            <input
              value={title}
              maxLength={120}
              required
              onChange={(e) => setTitle(e.target.value)}
              className={inputCls}
            />
          </label>
          <label className={labelCls}>
            {t("unique.capsuleBodyLabel")}
            <textarea
              value={body}
              maxLength={10000}
              rows={5}
              required
              onChange={(e) => setBody(e.target.value)}
              placeholder={t("unique.capsuleBodyPlaceholder")}
              className={`${inputCls} py-2`}
            />
          </label>
          <div>
            <UserPicker
              label={t("unique.capsuleRecipients")}
              placeholder={t("unique.capsuleRecipientSearch")}
              selected={recipients}
              onChange={setRecipients}
              max={20}
              excludeIds={[user.id]}
            />
            <p className="mt-1 text-sm text-muted-foreground">{t("unique.capsuleRecipientsHint")}</p>
            <Button
              type="button"
              size="sm"
              variant={toSelf ? "default" : "outline"}
              className="mt-2 min-h-11 rounded-full font-semibold"
              aria-pressed={toSelf}
              onClick={() => setToSelf((v) => !v)}
            >
              {t("unique.capsuleToSelf")}
            </Button>
          </div>
          <label className={labelCls}>
            {t("unique.capsuleOpensLabel")}
            <input
              type="datetime-local"
              value={opensAt}
              required
              onChange={(e) => setOpensAt(e.target.value)}
              className={inputCls}
            />
          </label>
          <div>
            <span className="block text-sm font-medium">{t("unique.capsulePhotos")}</span>
            {mediaUrls.length > 0 && (
              <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-5">
                {mediaUrls.map((url, index) => (
                  <img
                    key={`${url}-${index}`}
                    src={url}
                    alt=""
                    className="aspect-square w-full rounded-xl border border-border object-cover"
                  />
                ))}
              </div>
            )}
            <label className="mt-2 inline-flex min-h-11 cursor-pointer items-center rounded-full border border-border bg-card px-3 text-sm font-medium hover:bg-muted focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring">
              {t("unique.capsulePhotoAdd")}
              <input
                type="file"
                accept={IMAGE_ACCEPT}
                className="sr-only"
                disabled={uploading || mediaUrls.length >= 10}
                onChange={(e) => void onPhoto(e.target.files?.[0])}
              />
            </label>
          </div>
          <div>
            <span className="block text-sm font-medium">{t("unique.capsuleAudio")}</span>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant={recording ? "default" : "outline"}
                className="min-h-11 rounded-full font-semibold"
                aria-pressed={recording}
                disabled={uploading}
                onClick={() => void toggleRecording()}
              >
                {recording ? (
                  <Square className="size-4" aria-hidden="true" />
                ) : (
                  <Mic className="size-4" aria-hidden="true" />
                )}
                {recording ? t("unique.capsuleAudioStop") : t("unique.capsuleAudioRecord")}
              </Button>
              {audioPreview && (
                <>
                  <audio controls src={audioPreview} preload="metadata" />
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="min-h-11 text-destructive rounded-full font-semibold"
                    onClick={() => {
                      setAudioKey(null);
                      setAudioPreview(null);
                    }}
                  >
                    {t("unique.capsuleAudioRemove")}
                  </Button>
                </>
              )}
            </div>
          </div>
          <Button
            type="submit"
            className="min-h-11 rounded-full font-semibold"
            disabled={
              create.isPending ||
              uploading ||
              recording ||
              !title.trim() ||
              !body.trim() ||
              !opensAt ||
              recipientIds.length === 0
            }
          >
            {t("unique.capsuleCreateBtn")}
          </Button>
        </form>
        </CreateDisclosure>

        {capsules.isPending ? (
          <LoadingLine />
        ) : capsules.isError ? (
          <div className="mt-6">
            <ErrorLine />
          </div>
        ) : (
          <>
            <ContentTabs label={t("unique.capsuleTitle")} active={mailbox} onChange={setMailbox}
              className="mt-5 grid grid-cols-2 [&>button]:min-w-0 [&>button]:px-2 [&>button]:whitespace-normal [&>button]:wrap-anywhere" panelId="capsule-mailbox"
              tabs={[{ id: "received", label: t("unique.capsuleReceived") }, { id: "sent", label: t("unique.capsuleSent") }]} />
            <section id="capsule-mailbox" role="tabpanel" aria-labelledby={`capsule-mailbox-${mailbox}`} tabIndex={0} className="mt-3 rounded-xl focus-visible:outline-2 focus-visible:outline-ring">
              {capsules.data?.[mailbox].length ? <ul className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,20rem),1fr))]">
                {(capsules.data[mailbox] as CapsuleItem[]).map(capsule => <CapsuleCard key={capsule.id} capsule={capsule} />)}
              </ul> : <EmptyBox>{t("unique.capsuleEmpty")}</EmptyBox>}
            </section>
          </>
        )}
      </section>
    </SocialAppShell>
  );
}
