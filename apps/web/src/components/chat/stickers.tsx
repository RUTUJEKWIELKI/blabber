import { useEffect, useRef } from "react";

import { useI18n } from "@/lib/i18n";

/**
 * Built-in sticker / GIF-style set. No external GIF API: large emoji
 * and short text stickers sent through the `sticker` field. Localize the
 * action, not the artwork: the exact text the sender picks is delivered.
 */
export const STICKERS = [
  "🎉", "🔥", "❤️", "😂", "🥹", "👍", "👏", "🙌",
  "💯", "✨", "🌿", "☕", "🎧", "📚", "🚀", "🌙",
  "😴", "🤔", "😮", "🥳", "🫶", "💪", "👀", "🙏",
  "OK!", "GG", "LOL", "WOW", "YES", "NOPE", "+1", "BRB",
] as const;

export const REACTION_EMOJIS = ["❤️", "😂", "👍", "🔥", "😮", "😢", "🎉", "👀"] as const;

export function StickerPicker({ onPick }: { onPick: (sticker: string) => void }) {
  const { t } = useI18n();
  return (
    <div className="@container rounded-2xl border border-border bg-card shadow-(--shadow-card) p-3">
      <p className="text-xs font-medium text-muted-foreground">{t("chat.stickerHint")}</p>
      <div className="mt-3 grid grid-cols-4 gap-1.5 @md:grid-cols-8" role="group" aria-label={t("chat.stickers")}>
        {STICKERS.map((sticker) => (
          <button
            key={sticker}
            type="button"
            aria-label={t("contentUi.sendSticker", { sticker })}
            onClick={() => onPick(sticker)}
            className="flex min-h-12 cursor-pointer items-center justify-center rounded-xl border border-transparent bg-muted/40 text-xl transition-colors hover:border-primary/40 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
          >
            {sticker}
          </button>
        ))}
      </div>
    </div>
  );
}

export function ReactionPicker({ onPick, focusOnMount = false }: {
  onPick: (emoji: string) => void;
  focusOnMount?: boolean;
}) {
  const { t } = useI18n();
  const firstReaction = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!focusOnMount) return;
    // The anchored panel is hidden until its first position is measured.
    const frame = requestAnimationFrame(() => firstReaction.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [focusOnMount]);
  return (
    <div
      className="grid grid-cols-4 gap-0.5 rounded-2xl border border-border bg-card p-1 shadow-(--shadow-card) transition-none sm:grid-cols-8"
      role="group"
      aria-label={t("chat.react")}
    >
      {REACTION_EMOJIS.map((emoji) => (
        <button
          key={emoji}
          type="button"
          aria-label={t("contentUi.react", { emoji })}
          ref={emoji === REACTION_EMOJIS[0] ? firstReaction : undefined}
          data-overlay-item=""
          onClick={() => onPick(emoji)}
          className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-xl text-xl transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
        >
          {emoji}
        </button>
      ))}
    </div>
  );
}
