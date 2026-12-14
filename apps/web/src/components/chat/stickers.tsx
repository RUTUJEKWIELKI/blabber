import { useI18n } from "@/lib/i18n";

/**
 * Built-in sticker / GIF-style set. No external GIF API: large emoji
 * and short text stickers sent through the `sticker` field.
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
    <div className="rounded-2xl border border-border bg-card shadow-[0_2px_6px_rgba(16,24,40,0.035)] p-3">
      <p className="text-xs font-medium text-muted-foreground">{t("chat.stickerHint")}</p>
      <div className="mt-2 grid grid-cols-8 gap-1" role="group" aria-label={t("chat.stickers")}>
        {STICKERS.map((sticker) => (
          <button
            key={sticker}
            type="button"
            onClick={() => onPick(sticker)}
            className="flex min-h-11 cursor-pointer items-center justify-center rounded-xl text-xl transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
          >
            {sticker}
          </button>
        ))}
      </div>
    </div>
  );
}

export function ReactionPicker({ onPick }: { onPick: (emoji: string) => void }) {
  const { t } = useI18n();
  return (
    <div
      className="flex gap-0.5 rounded-2xl border border-border bg-card shadow-[0_2px_6px_rgba(16,24,40,0.035)] p-1"
      role="group"
      aria-label={t("chat.react")}
    >
      {REACTION_EMOJIS.map((emoji) => (
        <button
          key={emoji}
          type="button"
          aria-label={emoji}
          onClick={() => onPick(emoji)}
          className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-full text-lg transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
        >
          {emoji}
        </button>
      ))}
    </div>
  );
}
