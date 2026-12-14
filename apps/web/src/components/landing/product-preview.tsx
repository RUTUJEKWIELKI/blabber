import { Button } from "@astryxdesign/core/Button";
import { Bookmark, Heart } from "lucide-react";
import { useState } from "react";

import { useI18n } from "@/lib/i18n";

function Post({ author, text, isReply = false }: { author: string; text: string; isReply?: boolean }) {
  const { t } = useI18n();
  const [liked, setLiked] = useState(false);
  const [saved, setSaved] = useState(false);
  return (
    <article className="relative grid grid-cols-[2.5rem_minmax(0,1fr)] gap-3 pb-2">
      <span aria-hidden="true" className={`grid size-10 place-items-center rounded-full font-semibold text-[var(--avatar-foreground)] ring-4 ring-card ${author === "Ola" ? "bg-[var(--avatar-1)]" : author === "Jan" ? "bg-[var(--avatar-2)]" : "bg-[var(--avatar-4)]"}`}>
        {author[0]}
      </span>
      <div>
        <strong className="font-semibold">{author}</strong>
        <p className="mt-1 leading-6 wrap-anywhere">{text}</p>
        <button type="button" aria-label={isReply ? t("landing.demoLikeReply", { text: author }) : t("landing.demoLikePost")}
          aria-pressed={liked} onClick={() => setLiked(!liked)}
          className="-ml-2 inline-flex min-h-11 items-center gap-2 rounded-full px-2 text-sm font-medium text-muted-foreground hover:bg-primary/10 hover:text-primary-text active:bg-muted aria-pressed:text-primary-text">
          <Heart aria-hidden="true" size={17} fill={liked ? "currentColor" : "none"} />
          {liked ? t("landing.demoLiked") : t("landing.demoLike")}
        </button>
        <button type="button" aria-label={isReply ? t("landing.demoSaveReply", { text: author }) : t("landing.demoSavePost")}
          aria-pressed={saved} onClick={() => setSaved(!saved)}
          className="inline-flex min-h-11 items-center gap-2 rounded-full px-2 text-sm font-medium text-muted-foreground hover:bg-primary/10 hover:text-primary-text active:bg-muted aria-pressed:text-primary-text">
          <Bookmark aria-hidden="true" size={17} fill={saved ? "currentColor" : "none"} />
          {saved ? t("landing.demoSaved") : t("landing.demoSave")}
        </button>
      </div>
    </article>
  );
}

export function ProductPreview() {
  const { t } = useI18n();
  const [draft, setDraft] = useState("");
  const [replies, setReplies] = useState<string[]>([]);
  return (
    <figure id="podglad" aria-label={t("landing.previewLabel")} className="min-w-0 scroll-mt-20">
      <div className="rounded-2xl border border-border bg-card shadow-(--shadow-card) px-4 sm:px-6">
        <figcaption className="border-b border-border py-4 font-semibold">{t("landing.previewTitle")}</figcaption>
        <div className="relative pt-5 before:absolute before:top-8 before:bottom-20 before:left-5 before:w-px before:bg-border">
          <Post author="Ola" text={t("landing.demoPost1")} />
          <Post author="Jan" text={t("landing.demoPost2")} isReply />
          <div aria-live="polite">
            {replies.map((text, index) => <Post key={index} author={t("common.you")} text={text} isReply />)}
          </div>
        </div>
        <form className="border-t border-border py-4" onSubmit={(event) => {
          event.preventDefault();
          if (!draft.trim()) return;
          setReplies([...replies, draft.trim()]);
          setDraft("");
        }}>
          <label htmlFor="demo-reply" className="text-sm font-semibold">{t("landing.demoYourReply")}</label>
          <input id="demo-reply" value={draft} maxLength={280} onChange={(event) => setDraft(event.target.value)}
            placeholder={t("landing.demoReplyPlaceholder")} aria-describedby="demo-note"
            className="mt-2 min-h-11 w-full rounded-full border border-border bg-card px-4 outline-none transition-[border-color,box-shadow] duration-150 motion-reduce:transition-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15 text-base placeholder:text-muted-foreground" />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <p id="demo-note" className="max-w-40 text-sm text-muted-foreground">{t("landing.demoReplyNote")}</p>
            <Button className="min-h-11 rounded-full font-semibold" type="submit" size="lg" label={t("landing.demoReplyButton")} isDisabled={!draft.trim()} />
          </div>
        </form>
      </div>
    </figure>
  );
}
