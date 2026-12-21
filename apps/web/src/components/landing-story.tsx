import { Bookmark, MessageCircle, UserRound } from "lucide-react";

import { useI18n } from "@/lib/i18n";

const notes = [
  { title: "landing.story.feedTitle", body: "landing.story.feedBody", Icon: Bookmark },
  { title: "landing.story.conversationTitle", body: "landing.story.conversationBody", Icon: MessageCircle },
  { title: "landing.story.profileTitle", body: "landing.story.profileBody", Icon: UserRound },
] as const;

export function LandingStory() {
  const { t } = useI18n();

  return (
    <section id="funkcje" tabIndex={-1} aria-labelledby="funkcje-title" className="product-story">
      <header>
        <p>{t("landing.story.eyebrow")}</p>
        <h2 id="funkcje-title">{t("landing.story.title")}</h2>
      </header>
      <ol role="list">
        {notes.map(({ title, body, Icon }) => (
          <li key={title}>
            <Icon aria-hidden="true" className="product-story-icon" />
            <div>
              <h3>{t(title)}</h3>
              <p>{t(body)}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
