import noticeboard from "@/components/landing/noticeboard.svg";
import { useI18n } from "@/lib/i18n";

const notes = [
  {
    title: "landing.story.feedTitle",
    body: "landing.story.feedBody",
    stroke: "M28 5C16 1 3 12 3 23C3 34 15 39 27 34C39 29 41 12 30 7C24 4 17 6 13 9",
  },
  {
    title: "landing.story.conversationTitle",
    body: "landing.story.conversationBody",
    stroke: "M13 8C1 13 0 29 13 35C25 41 38 32 37 19C36 7 22 1 11 7C7 9 5 12 4 15",
  },
  {
    title: "landing.story.profileTitle",
    body: "landing.story.profileBody",
    stroke: "M32 9C24 0 7 6 4 18C0 30 10 39 22 36C34 34 41 21 34 11C31 7 26 6 22 6",
  },
] as const;

export function LandingStory() {
  const { t } = useI18n();

  return (
    <section
      id="funkcje"
      tabIndex={-1}
      aria-labelledby="funkcje-title"
      className="grid grid-cols-1 gap-y-7 border-t border-foreground/20 py-12 wrap-anywhere md:grid-cols-12 md:gap-x-6 md:py-16 lg:gap-x-10 lg:py-24"
    >
      <header className="self-end md:col-span-7 md:col-start-6 md:row-start-1 lg:col-span-6 lg:col-start-7">
        <p className="font-mono text-xs font-semibold tracking-widest text-primary-text uppercase">
          {t("landing.story.eyebrow")}
        </p>
        <h2
          id="funkcje-title"
          className="mt-3 text-3xl leading-tight font-bold tracking-tight text-balance sm:text-4xl xl:text-5xl"
        >
          {t("landing.story.title")}
        </h2>
      </header>
      <img
        src={noticeboard}
        alt=""
        loading="lazy"
        decoding="async"
        width={600}
        height={500}
        className="mx-auto h-auto w-full max-w-sm self-center md:col-span-5 md:col-start-1 md:row-span-2 md:row-start-1 md:max-w-none lg:col-span-6"
      />
      <ol
        role="list"
        className="self-start divide-y divide-foreground/15 md:col-span-7 md:col-start-6 md:row-start-2 lg:col-span-6 lg:col-start-7"
      >
        {notes.map(({ title, body, stroke }, index) => (
          <li key={title} className="relative py-5 ps-12 first:pt-0 last:pb-0 sm:ps-16">
            <p
              aria-hidden="true"
              className="absolute start-0 grid size-9 place-items-center font-mono text-base font-semibold text-primary-text sm:size-10"
            >
              <svg className="absolute inset-0 size-full" viewBox="0 0 40 40" fill="none">
                <path d={stroke} stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
              </svg>
              {index + 1}
            </p>
            <h3 className="text-xl leading-tight font-semibold tracking-tight text-balance lg:text-2xl">
              {t(title)}
            </h3>
            <p className="mt-1.5 max-w-lg text-base leading-relaxed text-pretty text-foreground/80">
              {t(body)}
            </p>
          </li>
        ))}
      </ol>
    </section>
  );
}
