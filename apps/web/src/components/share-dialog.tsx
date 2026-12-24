import { AnchoredOverlay, ModalOverlay, useMediaQuery } from "@blabber/ui/components/overlay";
import { cn } from "@blabber/ui/lib/utils";
import { Check, ChevronDown, CodeXml, Copy, Lock, Mail, MessageCircle, Share2, X } from "lucide-react";
import { useEffect, useRef, useState, type RefObject } from "react";
import { toast } from "sonner";
import { LinkPreviewArtwork } from "./post-link-card";

import {
  iframeEmbedCode,
  scriptEmbedCode,
  shareTargets,
  type EmbedThemeChoice,
} from "@/lib/share";
import { useI18n, type MessageKey } from "@/lib/i18n";

export type ShareDialogProps = {
  open: boolean;
  onClose: () => void;
  /** Popover heading, e.g. "Share post" */
  heading: string;
  /** Text used in share intents and the preview */
  text: string;
  /**
   * Link to share. Public content uses the /s/... embed URL;
   * non-public content must pass the in-app URL instead (the public
   * embed surface intentionally does not render it).
   */
  shareUrl: string;
  postId?: string;
  username?: string;
  embedUrl: (theme: EmbedThemeChoice) => string;
  /** Trigger element the popover anchors to (desktop). */
  anchorRef?: RefObject<HTMLElement | null>;
  /** False for friends/only-me posts and private profiles. */
  isPublic?: boolean;
  /** Navigate to messages after copying (router lives in parents). */
  onShareViaMessage?: () => void;
};

const THEMES: { id: EmbedThemeChoice; label: MessageKey }[] = [
  { id: "auto", label: "common.themeAuto" },
  { id: "light", label: "common.themeLight" },
  { id: "dark", label: "common.themeDark" },
];

/**
 * Compact share popover (320px, anchored to the share button through
 * a portal — see packages/ui overlay system) with a bottom sheet on
 * small screens. Replaces the old full dialog that rendered inside
 * the post card and was clipped by its paint containment.
 */
export function ShareDialog({
  open,
  onClose,
  heading,
  text,
  shareUrl,
  postId,
  username,
  embedUrl,
  anchorRef,
  isPublic = true,
  onShareViaMessage,
}: ShareDialogProps) {
  const { t } = useI18n();
  const [theme, setTheme] = useState<EmbedThemeChoice>("auto");
  const [copied, setCopied] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const [embedOpen, setEmbedOpen] = useState(false);
  const copiedTimer = useRef<number | null>(null);
  const isMobile = useMediaQuery("(max-width: 639px)");

  useEffect(() => {
    if (!open) {
      setCopied(null);
      setCopyFailed(false);
      setEmbedOpen(false);
    }
  }, [open]);
  useEffect(
    () => () => {
      if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current);
    },
    [],
  );

  if (!open) return null;

  const targets = shareTargets(shareUrl, text, t("share.emailLabel"));
  const canNativeShare =
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function" &&
    (typeof navigator.canShare !== "function" ||
      navigator.canShare({ title: heading, text, url: shareUrl }));

  async function writeClipboard(value: string): Promise<boolean> {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
        return true;
      }
      throw new Error("clipboard-unavailable");
    } catch {
      // Fallback for non-secure contexts / denied permission.
      try {
        const area = document.createElement("textarea");
        area.value = value;
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        const ok = document.execCommand("copy");
        area.remove();
        return ok;
      } catch {
        return false;
      }
    }
  }

  async function copy(kind: string, value: string, success: string) {
    if (await writeClipboard(value)) {
      setCopyFailed(false);
      setCopied(kind);
      toast.success(success);
      if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current);
      copiedTimer.current = window.setTimeout(() => setCopied(null), 2000);
      return true;
    }
    setCopyFailed(true);
    toast.error(t("share.couldNotCopy"));
    return false;
  }

  async function shareViaMessage() {
    if (await copy("message", shareUrl, t("share.viaMessageCopied"))) {
      onClose();
      onShareViaMessage?.();
    }
  }

  async function nativeShare() {
    try {
      await navigator.share({ title: heading, text, url: shareUrl });
      onClose();
    } catch (error) {
      // User dismissed the native sheet: not an error.
      if (error instanceof DOMException && error.name === "AbortError") return;
      toast.error(t("share.failed"));
    }
  }

  const rowClass =
    "flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-[10px] px-3 text-left text-sm font-medium text-popover-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring";
  const chipClass =
    "flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-[10px] border border-border bg-card px-3 text-sm font-medium text-card-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring";

  const content = (
    <div className="p-3">
      <div className="flex items-center justify-between gap-3 px-1">
        <h2 className="min-w-0 truncate text-[15px] leading-5 font-semibold">{heading}</h2>
        <button
          type="button"
          data-overlay-item=""
          aria-label={t("share.closeDialog")}
          onClick={onClose}
          className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          <X className="size-5" aria-hidden="true" />
        </button>
      </div>

      <div className="mt-1 flex min-w-0 items-start gap-3 rounded-[14px] border border-border bg-card p-3" data-share-preview="">
        <LinkPreviewArtwork className="size-12" />
        <div className="min-w-0 flex-1 py-0.5">
          {text.trim() && <p dir="auto" className="line-clamp-2 wrap-anywhere text-sm font-medium leading-5 text-foreground">{text}</p>}
          <p dir="ltr" className="mt-1 truncate text-xs leading-4 text-muted-foreground" title={shareUrl}>
            {shareUrl}
          </p>
        </div>
      </div>

      {!isPublic && (
        <p className="mt-2 flex items-start gap-2 px-1 text-[13px] leading-5 text-muted-foreground" role="note">
          <Lock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {t("share.privateNote")}
        </p>
      )}

      <div className="mt-2">
        <button
          type="button"
          data-overlay-item=""
          data-overlay-autofocus=""
          className={cn(rowClass, "bg-primary font-semibold text-primary-foreground hover:bg-primary-hover")}
          onClick={() => void copy("link", shareUrl, t("share.linkCopied"))}
        >
          {copied === "link" ? (
            <Check className="size-4 shrink-0" aria-hidden="true" />
          ) : (
            <Copy className="size-4 shrink-0" aria-hidden="true" />
          )}
          {t("share.copyLink")}
          <span className="sr-only" role="status">
            {copied === "link" ? t("share.linkCopied") : ""}
          </span>
        </button>
        {onShareViaMessage && (
          <button type="button" data-overlay-item="" className={rowClass} onClick={() => void shareViaMessage()}>
            <MessageCircle className="size-4 shrink-0" aria-hidden="true" />
            {t("share.viaMessage")}
          </button>
        )}
        {canNativeShare && (
          <button type="button" data-overlay-item="" className={rowClass} onClick={() => void nativeShare()}>
            <Share2 className="size-4 shrink-0" aria-hidden="true" />
            {t("common.more")}
          </button>
        )}
      </div>

      {copyFailed && (
        <div className="mt-2 px-1">
          <label className="text-[13px] font-medium text-destructive" htmlFor="share-link-fallback">
            {t("share.couldNotCopy")}
          </label>
          <input
            id="share-link-fallback"
            readOnly
            value={shareUrl}
            aria-label={t("share.linkLabel")}
            onFocus={(event) => event.target.select()}
            className="mt-1 min-h-11 w-full rounded-[10px] border border-border bg-muted/50 px-3 text-sm outline-none focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-ring"
          />
        </div>
      )}

      <div className="mt-2 grid grid-cols-2 gap-1.5">
        {targets.map((target) => (
          <a
            key={target.id}
            data-overlay-item=""
            href={target.href}
            {...(target.id === "email" ? {} : { target: "_blank", rel: "noreferrer noopener" })}
            aria-label={t("share.shareOn", { service: target.label })}
            onClick={onClose}
            className={chipClass}
          >
            {target.id === "email" && <Mail className="size-4 shrink-0" aria-hidden="true" />}
            {target.label}
          </a>
        ))}
      </div>

      {isPublic && (
        <div className="mt-2 border-t border-border pt-1">
          <button
            type="button"
            data-overlay-item=""
            aria-expanded={embedOpen}
            className={rowClass}
            onClick={() => setEmbedOpen((value) => !value)}
          >
            <CodeXml className="size-4 shrink-0" aria-hidden="true" />
            {t("share.embedTitle")}
            <ChevronDown
              className={cn("ml-auto size-4 shrink-0 transition-transform", embedOpen && "rotate-180")}
              aria-hidden="true"
            />
          </button>
          {embedOpen && (
            <div className="px-1 pb-1">
              <div className="flex gap-1" role="group" aria-label={t("share.embedTheme")}>
                {THEMES.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    data-overlay-item=""
                    aria-pressed={theme === option.id}
                    onClick={() => setTheme(option.id)}
                    className={cn(
                      "min-h-11 flex-1 cursor-pointer rounded-[10px] border px-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                      theme === option.id
                        ? "border-primary bg-primary/10 text-primary-text"
                        : "border-border text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {t(option.label)}
                  </button>
                ))}
              </div>
              {(
                [
                  ["iframe", t("share.iframe"), iframeEmbedCode(embedUrl(theme), heading, postId ? 240 : 220)],
                  [
                    "script",
                    t("share.scriptAuto"),
                    scriptEmbedCode({ postId, username, theme, shareUrl, label: text }),
                  ],
                ] as const
              ).map(([kind, label, code]) => (
                <div key={kind} className="mt-2">
                  <label className="text-[13px] font-medium text-muted-foreground" htmlFor={`share-embed-${kind}`}>
                    {label}
                  </label>
                  <div className="mt-1 flex gap-1.5">
                    <textarea
                      id={`share-embed-${kind}`}
                      readOnly
                      rows={2}
                      value={code}
                      className="min-w-0 flex-1 resize-none rounded-[10px] border border-border bg-muted/50 px-2.5 py-2 font-mono text-xs leading-5 outline-none focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-ring"
                      onFocus={(event) => event.target.select()}
                    />
                    <button
                      type="button"
                      data-overlay-item=""
                      className={cn(chipClass, "shrink-0 text-primary-text hover:bg-primary/10")}
                      onClick={() => void copy(kind, code, t("share.embedCodeCopied"))}
                    >
                      {copied === kind ? (
                        <Check className="size-4" aria-hidden="true" />
                      ) : (
                        <Copy className="size-4" aria-hidden="true" />
                      )}
                      {t("common.copy")}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );

  const panelClass =
    "border border-border bg-popover text-popover-foreground shadow-(--shadow-dialog)";

  if (isMobile || !anchorRef) {
    return (
      <ModalOverlay
        open={open}
        onClose={onClose}
        aria-label={heading}
        sheet
        className={cn(panelClass, "max-w-md rounded-t-[16px] sm:rounded-[16px]")}
      >
        {content}
      </ModalOverlay>
    );
  }

  return (
    <AnchoredOverlay
      open={open}
      onClose={onClose}
      anchor={anchorRef}
      side="bottom"
      align="end"
      role="dialog"
      aria-label={heading}
      autoFocus
      className={cn(panelClass, "w-80 rounded-[14px]")}
    >
      {content}
    </AnchoredOverlay>
  );
}
