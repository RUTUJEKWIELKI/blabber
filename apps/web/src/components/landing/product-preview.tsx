import { Button } from "@astryxdesign/core/Button";
import { Bookmark, Heart } from "lucide-react";
import { useState } from "react";

function Post({ author, text }: { author: string; text: string }) {
  const [liked, setLiked] = useState(false);
  const [saved, setSaved] = useState(false);
  return (
    <article className="relative grid grid-cols-[2.5rem_minmax(0,1fr)] gap-3 pb-2">
      <span aria-hidden="true" className={`grid size-10 place-items-center rounded-full font-bold text-[var(--avatar-foreground)] ring-4 ring-card ${author === "Ola" ? "bg-[var(--avatar-1)]" : author === "Jan" ? "bg-[var(--avatar-2)]" : "bg-[var(--avatar-4)]"}`}>
        {author[0]}
      </span>
      <div>
        <strong className="font-semibold">{author}</strong>
        <p className="mt-1 leading-6 wrap-anywhere">{text}</p>
        <button type="button" aria-label={author === "Ola" ? "Polub wpis" : `Polub odpowiedź: ${author}`}
          aria-pressed={liked} onClick={() => setLiked(!liked)}
          className="-ml-2 inline-flex min-h-11 items-center gap-2 rounded-control px-2 text-sm font-medium text-muted-foreground hover:text-primary active:bg-muted aria-pressed:text-primary">
          <Heart aria-hidden="true" size={17} fill={liked ? "currentColor" : "none"} />
          {liked ? "Polubiono" : "Polub"}
        </button>
        <button type="button" aria-label={author === "Ola" ? "Zapisz wpis" : `Zapisz odpowiedź: ${author}`}
          aria-pressed={saved} onClick={() => setSaved(!saved)}
          className="inline-flex min-h-11 items-center gap-2 rounded-control px-2 text-sm font-medium text-muted-foreground hover:text-primary active:bg-muted aria-pressed:text-primary">
          <Bookmark aria-hidden="true" size={17} fill={saved ? "currentColor" : "none"} />
          {saved ? "Zapisano" : "Zapisz"}
        </button>
      </div>
    </article>
  );
}

export function ProductPreview() {
  const [draft, setDraft] = useState("");
  const [replies, setReplies] = useState<string[]>([]);
  return (
    <figure id="podglad" aria-label="Podgląd aplikacji Incommon" className="min-w-0 scroll-mt-20 rounded-panel bg-muted p-2 sm:p-5">
      <div className="rounded-panel border border-border bg-card px-4 shadow-lg shadow-black/5 sm:px-6">
        <figcaption className="border-b border-border py-4 font-semibold">Przykładowa rozmowa</figcaption>
        <div className="relative pt-5 before:absolute before:top-8 before:bottom-20 before:left-5 before:w-px before:bg-border">
          <Post author="Ola" text="Mam wolne popołudnie w Krakowie. Gdzie idziecie, kiedy chcecie pobyć chwilę w ciszy? #krakow" />
          <Post author="Jan" text="Na Kopiec Krakusa. Weź coś ciepłego i zostań do zachodu słońca." />
          <div aria-live="polite">
            {replies.map((text, index) => <Post key={index} author="Ty" text={text} />)}
          </div>
        </div>
        <form className="border-t border-border py-4" onSubmit={(event) => {
          event.preventDefault();
          if (!draft.trim()) return;
          setReplies([...replies, draft.trim()]);
          setDraft("");
        }}>
          <label htmlFor="demo-reply" className="text-sm font-semibold">Twoja odpowiedź</label>
          <input id="demo-reply" value={draft} maxLength={280} onChange={(event) => setDraft(event.target.value)}
            placeholder="A Ty dokąd idziesz?" aria-describedby="demo-note"
            className="mt-2 min-h-11 w-full rounded-control border border-input bg-card px-3 text-base placeholder:text-muted-foreground" />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <p id="demo-note" className="max-w-40 text-sm text-muted-foreground">Odpowiedź widać tylko u Ciebie.</p>
            <Button className="min-h-11" type="submit" size="lg" label="Odpowiedz" isDisabled={!draft.trim()} />
          </div>
        </form>
      </div>
    </figure>
  );
}
