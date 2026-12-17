import { HStack } from "@astryxdesign/core/Stack";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@blabber/ui/components/tabs";
import { MessageCircle, Newspaper, UserRound } from "lucide-react";
import { useId, useState } from "react";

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
      <p className="leading-tight">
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
      <p className="text-base leading-snug text-pretty @sm/demo:text-lg">{t("landing.demo.post")}</p>
      <img
        src={sketch}
        alt=""
        width={560}
        height={220}
        className="landing-print min-h-32 w-full grow rounded-lg object-cover"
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
          {t("landing.demoLike")}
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
          {t("landing.demoSave")}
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
                ? "mr-6 self-start rounded-2xl rounded-bl-sm bg-muted px-4 py-3 @sm/demo:mr-16"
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
      <p className="mt-4">
        <strong className="block text-title font-bold tracking-tight">{t("landing.demo.name")}</strong>
        <small className="text-sm text-muted-foreground">{t("landing.demo.handle")}</small>
      </p>
      <p className="mt-3 text-base leading-snug text-pretty @sm/demo:text-lg">{t("landing.demo.bio")}</p>
    </article>
  );
}

export function LandingDemo() {
  const { t } = useI18n();
  const caption = useId();
  const [active, setActive] = useState<DemoView>("feed");
  return (
    <figure
      id="podglad"
      tabIndex={-1}
      aria-labelledby={caption}
      className="@container/demo relative isolate mr-3 min-w-0 scroll-mt-20 wrap-anywhere focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
    >
      <figcaption id={caption} className="mb-2 flex items-center justify-end gap-2 text-sm font-medium text-muted-foreground">
        {t("landing.demo.label")}
        <svg aria-hidden="true" viewBox="0 0 52 38" className="mr-3 w-11 shrink-0 text-primary-text">
          <g fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5">
            <path className="landing-pointer" pathLength={1} d="M3 16C36 27 47 7 37 4c-9-3-15 14 10 29" />
            <path className="landing-tip" pathLength={1} d="M34 31l14 3-2-12" />
          </g>
        </svg>
      </figcaption>
      <Tabs
        value={active}
        onValueChange={setActive}
        className="relative isolate grid gap-0 before:absolute before:inset-x-0 before:top-12 before:bottom-0 before:-z-10 before:translate-x-1.5 before:translate-y-1.5 before:rotate-1 before:rounded-xl before:bg-primary"
      >
        <TabsList
          aria-label={t("landing.preview")}
          activateOnFocus
          className="row-start-1 items-stretch gap-1 overflow-visible border-foreground"
        >
          {views.map(({ value, label, Icon }) => (
            <TabsTrigger
              key={value}
              value={value}
              className="-mb-px min-w-0 grow shrink cursor-pointer rounded-t-xl border border-foreground bg-muted px-1 py-2 text-sm font-semibold whitespace-normal text-foreground hover:bg-card focus-visible:-outline-offset-4 after:hidden data-active:border-b-card data-active:bg-card data-active:text-primary-text @sm/demo:min-h-12 @sm/demo:text-base"
            >
              <Icon className="hidden @sm/demo:block" aria-hidden="true" />
              {t(label)}
            </TabsTrigger>
          ))}
        </TabsList>
        {/* All sheets share a grid cell so the page stays still on tab changes.
            Inert, invisible sheets reserve space without exposing their controls. */}
        {views.map(({ value, Panel }) => (
          <TabsContent
            key={value}
            keepMounted
            value={value}
            className={sheet}
            render={(props, state) => (
              <section {...props} hidden={false} aria-hidden={state.hidden} />
            )}
          >
            <Panel t={t} isActive={active === value} />
          </TabsContent>
        ))}
      </Tabs>
    </figure>
  );
}

const sheet = "col-start-1 row-start-2 rounded-b-xl border border-t-0 border-foreground bg-card text-card-foreground focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-ring inert:invisible aria-hidden:invisible";
