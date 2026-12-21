import { ArrowUpRight, Bookmark, Gamepad2, Grid2X2, MessageCircle, Sparkles, UserRound } from "lucide-react";

import { useI18n, type I18n } from "@/lib/i18n";
import { PLAY_GAME_NAMES } from "@/lib/i18n/play-hub";
import { productLandingCopy, showcaseGamesCopy } from "@/lib/i18n/product-landing";

import portrait from "./landing/mia.svg";
import sketch from "./landing/sketch-walk.svg";
import "./landing/landing-story.css";

type PreviewProps = Pick<I18n, "t">;
const games = [
  ["pattern-echo", Sparkles],
  ["merge-blocks", Grid2X2],
  ["light-grid", Gamepad2],
] as const;

function Feed({ t }: PreviewProps) {
  return (
    <div className="story-feed">
      <p className="story-post-text">{t("landing.demo.post")}</p>
      <img src={sketch} alt="" width={560} height={220} loading="lazy" />
      <div className="story-sample-footer">
        <span><img src={portrait} width={28} height={28} alt="" loading="lazy" />{t("landing.demo.name")}</span>
        <span><Bookmark aria-hidden="true" size={16} />{t("landing.demoSaved")}</span>
      </div>
    </div>
  );
}

function Messages({ t }: PreviewProps) {
  return (
    <div className="story-chat">
      <div><strong>{t("landing.demo.you")}</strong><p>{t("landing.demo.ask")}</p></div>
      <div><strong>{t("landing.demo.name")}</strong><p>{t("landing.demo.answer")}</p></div>
      <div><strong>{t("landing.demo.you")}</strong><p>{t("landing.demo.reply")}</p></div>
    </div>
  );
}

function Profile({ t }: PreviewProps) {
  return (
    <div className="story-profile">
      <img className="story-profile-banner" src={sketch} width={560} height={220} alt="" loading="lazy" />
      <img src={portrait} width={72} height={72} alt="" loading="lazy" />
      <div>
        <strong>{t("landing.demo.name")}</strong>
        <span>{t("landing.demo.handle")}</span>
        <p>{t("landing.demo.bio")}</p>
      </div>
    </div>
  );
}

const notes = [
  { title: "landing.story.feedTitle", body: "landing.story.feedBody", label: "landing.demo.feed", Icon: Bookmark, Preview: Feed, kind: "feed" },
  { title: "landing.story.conversationTitle", body: "landing.story.conversationBody", label: "landing.demo.messages", Icon: MessageCircle, Preview: Messages, kind: "messages" },
  { title: "landing.story.profileTitle", body: "landing.story.profileBody", label: "landing.demo.profile", Icon: UserRound, Preview: Profile, kind: "profile" },
] as const;

export function LandingStory() {
  const { t, language } = useI18n();
  const [gameTitle, gameBody] = showcaseGamesCopy[language];

  return (
    <section id="funkcje" tabIndex={-1} aria-labelledby="funkcje-title" className="product-story">
      <header>
        <p>{t("landing.story.eyebrow")}</p>
        <h2 id="funkcje-title">{t("landing.story.title")}</h2>
      </header>
      <ol role="list" className="story-grid">
        {notes.map(({ title, body, label, Icon, Preview, kind }) => (
          <li key={title} className={`story-card story-card-${kind}`}>
            <div className="story-copy">
              <p className="story-label"><Icon aria-hidden="true" />{t(label)}</p>
              <h3>{t(title)}</h3>
              <p className="story-body">{t(body)}</p>
            </div>
            <div className="story-preview">
              <p className="story-preview-chrome"><Icon aria-hidden="true" />{t(label)}<span aria-hidden="true" /></p>
              <Preview t={t} />
            </div>
          </li>
        ))}
      </ol>
      <article className="story-arcade">
        <div className="story-copy">
          <p className="story-label"><Gamepad2 aria-hidden="true" />{t("nav.play")}</p>
          <h3>{gameTitle}</h3>
          <p className="story-body">{gameBody}</p>
          <a className="story-docs" href="/docs/apps-and-games">
            {productLandingCopy(language).documentation}<ArrowUpRight aria-hidden="true" size={16} />
          </a>
        </div>
        <ul role="list" className="story-games">
          {games.map(([name, Icon]) => (
            <li key={name}><Icon aria-hidden="true" /><span>{PLAY_GAME_NAMES[name]}</span></li>
          ))}
        </ul>
      </article>
    </section>
  );
}
