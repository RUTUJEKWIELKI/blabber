import { Button } from "@blabber/ui/components/button";
import { cn } from "@blabber/ui/lib/utils";
import { Check, Copy, Mail, Share2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import {
  iframeEmbedCode,
  scriptEmbedCode,
  shareTargets,
  type EmbedThemeChoice,
} from "@/lib/share";
import { translate, useI18n, type MessageKey } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";

export type ShareDialogProps = {
  open: boolean;
  onClose: () => void;
  /** Dialog heading, e.g. "Share post" */
  heading: string;
  /** Text used in share intents and the preview card */
  text: string;
  /** Public share URL (/s/...) that crawlers render as an embed */
  shareUrl: string;
  postId?: string;
  username?: string;
  embedUrl: (theme: EmbedThemeChoice) => string;
};

const THEMES: { id: EmbedThemeChoice; label: MessageKey }[] = [
  { id: "auto", label: "common.themeAuto" },
  { id: "light", label: "common.themeLight" },
  { id: "dark", label: "common.themeDark" },
];

async function copyText(value: string, success: string) {
  try {
    await navigator.clipboard.writeText(value);
    toast.success(success);
    return true;
  } catch {
    toast.error(translate(getLanguage(), "share.couldNotCopy"));
    return false;
  }
}

export function ShareDialog({ open, onClose, heading, text, shareUrl, postId, username, embedUrl }: ShareDialogProps) {
  const { t } = useI18n();
  const [theme, setTheme] = useState<EmbedThemeChoice>("auto");
  const [copied, setCopied] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<Element | null>(null);

  useEffect(() => {
    if (!open) return;
    returnFocusRef.current = document.activeElement;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
        return;
      }
      // Focus trap: keep Tab cycling inside the dialog.
      if (event.key !== "Tab" || !dialogRef.current) return;
      const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not(:disabled), textarea:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) return;
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !dialogRef.current.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !dialogRef.current.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (returnFocusRef.current instanceof HTMLElement) returnFocusRef.current.focus();
    };
  }, [open, onClose]);

  if (!open) return null;

  const targets = shareTargets(shareUrl, text, t("share.emailLabel"));
  const iframeCode = iframeEmbedCode(embedUrl(theme), heading, postId ? 240 : 220);
  const scriptCode = scriptEmbedCode({
    postId,
    username,
    theme,
    shareUrl,
    label: text,
  });
  const canNativeShare = typeof navigator !== "undefined" && "share" in navigator;

  async function copy(kind: string, value: string, success: string) {
    if (await copyText(value, success)) {
      setCopied(kind);
      setTimeout(() => setCopied(null), 2000);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-6"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={heading}
        className="max-h-[92dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-[16px] border border-border bg-card p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] text-card-foreground shadow-[0_16px_40px_rgba(16,24,40,0.14)] sm:rounded-[16px] sm:p-6"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <h2 className="min-w-0 text-[17px] leading-6 font-semibold tracking-[-0.01em] break-words">{heading}</h2>
          <Button
            ref={closeRef}
            type="button"
            variant="ghost"
            size="icon-sm"
            className="min-h-11 min-w-11 rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label={t("share.closeDialog")}
            onClick={onClose}
          >
            <X className="size-5" aria-hidden="true" />
          </Button>
        </div>

        <div className="mt-4 rounded-[14px] border border-border bg-muted/50 px-4 py-3">
          <p className="text-sm font-semibold">incommon</p>
          <p className="mt-1 line-clamp-3 text-[15px] leading-[1.4] break-words">{text}</p>
          <p className="mt-1 truncate text-[13px] text-muted-foreground" title={shareUrl}>{shareUrl}</p>
        </div>
        <p className="mt-2 text-xs leading-5 text-muted-foreground">
          {t("share.previewNote")}
        </p>

        <div className="mt-5 grid grid-cols-2 gap-2">
          <Button type="button" className="min-h-11 justify-start rounded-full bg-primary px-4 font-semibold text-primary-foreground hover:bg-primary/90" onClick={() => void copy("link", shareUrl, t("share.linkCopied"))}>
            {copied === "link" ? <Check className="size-4" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
            {t("share.copyLink")}
          </Button>
          <Button
            type="button"
            variant="outline"
            className="min-h-11 justify-start rounded-full border-border bg-card px-4 font-semibold hover:bg-muted"
            onClick={() => void copy("discord", shareUrl, t("share.discordCopied"))}
          >
            <Copy className="size-4" aria-hidden="true" />
            Discord
          </Button>
          {targets.map((target) => (
            <Button
              key={target.id}
              variant="outline"
              className="min-h-11 justify-start rounded-full border-border bg-card px-4 font-semibold hover:bg-muted"
              render={
                <a
                  href={target.href}
                  {...(target.id === "email" ? {} : { target: "_blank", rel: "noreferrer noopener" })}
                  aria-label={t("share.shareOn", { service: target.label })}
                />
              }
            >
              {target.id === "email" ? (
                <Mail className="size-4" aria-hidden="true" />
              ) : (
                <Share2 className="size-4" aria-hidden="true" />
              )}
              {target.label}
            </Button>
          ))}
          {canNativeShare && (
            <Button
              type="button"
              variant="outline"
              className="min-h-11 justify-start rounded-full border-border bg-card px-4 font-semibold hover:bg-muted"
              onClick={() => void navigator.share({ title: heading, text, url: shareUrl }).catch(() => undefined)}
            >
              <Share2 className="size-4" aria-hidden="true" />
              {t("common.more")}
            </Button>
          )}
        </div>
        <p className="mt-2 text-xs leading-5 text-muted-foreground">
          {t("share.discordNote")}
        </p>

        <div className="mt-6 border-t border-border pt-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-semibold">{t("share.embedTitle")}</h3>
            <div className="flex gap-1" role="group" aria-label={t("share.embedTheme")}>
              {THEMES.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={theme === option.id}
                  onClick={() => setTheme(option.id)}
                  className={cn(
                    "min-h-11 rounded-full border px-3 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                    theme === option.id
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-border text-muted-foreground hover:text-foreground",
                  )}
                >
                  {t(option.label)}
                </button>
              ))}
            </div>
          </div>

          <label className="mt-4 block text-[13px] font-semibold text-muted-foreground" htmlFor="share-embed-iframe">
            {t("share.iframe")}
          </label>
          <div className="mt-1 flex gap-2">
            <textarea
              id="share-embed-iframe"
              readOnly
              rows={3}
              value={iframeCode}
              className="min-w-0 flex-1 resize-none rounded-[12px] border border-border bg-muted/50 px-3 py-2 font-mono text-xs leading-5 outline-none focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              onFocus={(event) => event.target.select()}
            />
            <Button type="button" variant="outline" className="min-h-11 shrink-0 rounded-full border-border bg-card px-4 font-semibold text-primary hover:bg-primary/10 hover:text-primary" onClick={() => void copy("iframe", iframeCode, t("share.embedCodeCopied"))}>
              {copied === "iframe" ? <Check className="size-4" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
              {t("common.copy")}
            </Button>
          </div>

          <label className="mt-4 block text-[13px] font-semibold text-muted-foreground" htmlFor="share-embed-script">
            {t("share.scriptAuto")}
          </label>
          <div className="mt-1 flex gap-2">
            <textarea
              id="share-embed-script"
              readOnly
              rows={3}
              value={scriptCode}
              className="min-w-0 flex-1 resize-none rounded-[12px] border border-border bg-muted/50 px-3 py-2 font-mono text-xs leading-5 outline-none focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              onFocus={(event) => event.target.select()}
            />
            <Button type="button" variant="outline" className="min-h-11 shrink-0 rounded-full border-border bg-card px-4 font-semibold text-primary hover:bg-primary/10 hover:text-primary" onClick={() => void copy("script", scriptCode, t("share.embedCodeCopied"))}>
              {copied === "script" ? <Check className="size-4" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
              {t("common.copy")}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
