import { HStack } from "@astryxdesign/core/Stack";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@blabber/ui/components/tabs";
import { Bell, Bookmark, Compass, Home, MessageCircle, Newspaper, UserRound } from "lucide-react";
import { useId, useState } from "react";

import { BrandWordmark } from "./brand-wordmark";
import { PostActionButton } from "./post-action-button";
import { useI18n, type I18n } from "@/lib/i18n";
import portrait from "./landing/mia.svg";
import sketch from "./landing/sketch-walk.svg";

const views = [
  { value: "feed", label: "landing.demo.feed", Icon: Newspaper, Panel: SamplePost },
  { value: "messages", label: "landing.demo.messages", Icon: MessageCircle, Panel: SampleConversation },
  { value: "profile", label: "landing.demo.profile", Icon: UserRound, Panel: SampleProfile },
] as const;

type DemoProps = Pick<I18n, "t">;
type DemoView = (typeof views)[number]["value"];

function Byline({ t }: DemoProps) {
  return (
    <HStack align="center" gap={3}>
      <img src={portrait} width={44} height={44} className="size-11 rounded-full" alt="" />
      <p className="leading-tight text-foreground">
        <strong className="font-semibold">{t("landing.demo.name")}</strong>
        <small className="block text-sm text-muted-foreground">{t("landing.demo.handle")}</small>
      </p>
    </HStack>
  );
}

function SamplePost({ t, isActive }: DemoProps & { isActive: boolean }) {
  const [liked, setLiked] = useState(false);
  const [saved, setSaved] = useState(false);

  return (
    <article className="flex h-full flex-col gap-3 px-4 pt-5 pb-2 @sm/demo:px-6 @sm/demo:pt-6">
      <Byline t={t} />
      <p className="text-base leading-snug text-pretty text-foreground @sm/demo:text-lg">{t("landing.demo.post")}</p>
      <img
        src={sketch}
        alt=""
        width={560}
        height={220}
        className="product-window-print landing-print w-full grow rounded-lg object-cover"
      />
      <HStack className="-mx-3 -mt-2" justify="between" wrap="wrap">
        <PostActionButton
          action="like"
          variant="ghost"
          size="sm"
          aria-pressed={liked}
          tabIndex={isActive ? 0 : -1}
          aria-label={t("landing.demoLikePost")}
          onClick={() => setLiked(!liked)}
          className="cursor-pointer aria-pressed:text-primary-text"
        >
          {t(liked ? "landing.demoLiked" : "landing.demoLike")}
        </PostActionButton>
        <PostActionButton
          action="bookmark"
          variant="ghost"
          size="sm"
          aria-pressed={saved}
          tabIndex={isActive ? 0 : -1}
          aria-label={t("landing.demoSavePost")}
          onClick={() => setSaved(!saved)}
          className="cursor-pointer aria-pressed:text-primary-text"
        >
          {t(saved ? "landing.demoSaved" : "landing.demoSave")}
        </PostActionButton>
      </HStack>
    </article>
  );
}

function SampleConversation({ t }: DemoProps) {
  return (
    <article className="flex h-full flex-col px-4 py-5 @sm/demo:p-6">
      <Byline t={t} />
      <ol className="landing-replies mt-4 flex grow flex-col justify-evenly gap-3 border-t border-border pt-4 text-base @sm/demo:gap-5 @sm/demo:pt-6">
        {(["landing.demo.ask", "landing.demo.answer", "landing.demo.reply"] as const).map((key) => {
          const fromMia = key === "landing.demo.answer";
          return (
            <li
              key={key}
              className={fromMia
                ? "mr-6 self-start rounded-2xl rounded-bl-sm bg-muted px-4 py-3 text-foreground @sm/demo:mr-16"
                : "ml-6 self-end rounded-2xl rounded-br-sm bg-primary-text px-4 py-3 text-card @sm/demo:ml-16"}
            >
              <strong className="sr-only">{t(fromMia ? "landing.demo.name" : "landing.demo.you")}: </strong>
              {t(key)}
            </li>
          );
        })}
      </ol>
    </article>
  );
}

function SampleProfile({ t }: DemoProps) {
  return (
    <article className="p-4 @sm/demo:p-6">
      <img src={sketch} alt="" width={560} height={220} className="h-28 w-full rounded-lg object-cover @sm/demo:h-36" />
      <img
        src={portrait}
        width={88}
        height={88}
        className="landing-portrait relative -mt-12 ml-3 size-22 rounded-full ring-4 ring-card"
        alt=""
      />
      <p className="mt-4 text-foreground">
        <strong className="block text-title font-bold tracking-tight">{t("landing.demo.name")}</strong>
        <small className="text-sm text-muted-foreground">{t("landing.demo.handle")}</small>
      </p>
      <p className="mt-3 text-base leading-snug text-pretty text-foreground @sm/demo:text-lg">{t("landing.demo.bio")}</p>
    </article>
  );
}

const shortcutLinks = [
  ["nav.home", Home],
  ["nav.explore", Compass],
  ["nav.notifications", Bell],
  ["nav.messages", MessageCircle],
] as const;

export function LandingDemo() {
  const { t } = useI18n();
  const caption = useId();
  const [active, setActive] = useState<DemoView>("feed");

  return (
    <figure id="podglad" tabIndex={-1} aria-labelledby={caption} className="@container/demo product-window">
      <figcaption className="product-window-top">
        <span aria-hidden="true"><BrandWordmark className="product-window-brand" /></span>
        <span id={caption} className="product-window-caption"><span aria-hidden="true" />{t("landing.demo.label")}</span>
      </figcaption>
      <div className="product-window-layout">
        <aside className="product-window-nav" aria-hidden="true">
          <ul>
            {shortcutLinks.map(([label, Icon]) => (
              <li key={label} data-current={label === (active === "messages" ? "nav.messages" : "nav.home")}>
                <Icon aria-hidden="true" />{t(label)}
              </li>
            ))}
          </ul>
        </aside>

        <div className="product-window-board">
          <p aria-hidden="true" className="product-window-room">{t("room.title")}</p>
          <Tabs value={active} onValueChange={setActive} className="product-window-tabs grid gap-0">
            <TabsList aria-label={t("landing.preview")} activateOnFocus className="product-window-tablist row-start-1 grid overflow-visible">
              {views.map(({ value, label, Icon }) => (
                <TabsTrigger key={value} value={value} className="product-window-tab min-w-0 px-1 whitespace-normal focus-visible:-outline-offset-2">
                  <Icon aria-hidden="true" />{t(label)}
                </TabsTrigger>
              ))}
            </TabsList>
            {/* Hidden views reserve the same grid area without exposing controls. */}
            {views.map(({ value, Panel }) => (
              <TabsContent
                key={value}
                keepMounted
                value={value}
                className="product-window-panel inert:invisible aria-hidden:invisible"
                render={(props, state) => (
                  <section {...props} hidden={false} aria-hidden={state.hidden} />
                )}
              >
                <Panel t={t} isActive={active === value} />
              </TabsContent>
            ))}
          </Tabs>
        </div>

        <aside className="product-window-shelf" aria-hidden="true">
          <p>{t("room.shelf")}</p>
          <ul>
            <li><Bookmark aria-hidden="true" />{t("nav.bookmarks")}</li>
            <li><UserRound aria-hidden="true" />{t("nav.profile")}</li>
          </ul>
        </aside>
      </div>
    </figure>
  );
}
