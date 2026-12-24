import { DeskLead, agendaMonths } from "@/components/community-desk/desk";
import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { CalendarPlus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { EventCard, type EventItem } from "@/components/extras/event-card";
import {
  EmptyBox,
  ErrorLine,
  LoadingLine,
  inputCls,
  labelCls,
  panelCls,
  useInvalidate,
} from "@/components/extras/shared";
import { CreateDisclosure } from "@/components/create-disclosure";
import SocialAppShell from "@/components/social-app-shell";
import { translate, useI18n } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/events")({
  component: EventsPage,
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.events") }] }),
});

const SCOPES = [
  { id: "upcoming", label: "extras.eventUpcoming" },
  { id: "mine", label: "extras.eventMine" },
  { id: "all", label: "extras.eventAll" },
] as const;

function EventsPage() {
  const { t, tError, language } = useI18n();
  const { session } = Route.useRouteContext();
  const user = session.data!.user;
  const invalidate = useInvalidate();
  const [scope, setScope] = useState<(typeof SCOPES)[number]["id"]>("upcoming");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [location, setLocation] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [imageUrl, setImageUrl] = useState("");

  const events = useQuery(trpc.extras.listEvents.queryOptions({ scope }));
  const create = useMutation(
    trpc.extras.createEvent.mutationOptions({
      onSuccess: async () => {
        toast.success(t("extras.eventCreated"));
        setTitle("");
        setDescription("");
        setLocation("");
        setStartsAt("");
        setEndsAt("");
        setImageUrl("");
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );

  return (
    <SocialAppShell activePage="explore">
      <section className="cd-page">
        <DeskLead area="events" title={t("extras.eventsTitle")} description={t("extras.eventsSubtitle")} />

        <CreateDisclosure label={t("extras.eventCreate")} className="mt-6" panelClassName="mt-4">
        <form
          className={`${panelCls} space-y-4`}
          onSubmit={(event) => {
            event.preventDefault();
            if (!title.trim() || !startsAt) return;
            create.mutate({
              title: title.trim(),
              description: description.trim() || undefined,
              location: location.trim() || undefined,
              startsAt: new Date(startsAt).toISOString(),
              endsAt: endsAt ? new Date(endsAt).toISOString() : undefined,
              imageUrl: imageUrl.trim() || undefined,
            });
          }}
        >
          <label className={labelCls}>
            {t("extras.eventTitleLabel")}
            <input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} className={inputCls} />
          </label>
          <label className={labelCls}>
            {t("extras.eventDescription")}
            <textarea
              value={description}
              maxLength={1000}
              rows={3}
              onChange={(e) => setDescription(e.target.value)}
              className={`${inputCls} min-h-20 resize-none py-2`}
            />
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className={labelCls}>
              {t("extras.eventLocation")}
              <input value={location} maxLength={200} onChange={(e) => setLocation(e.target.value)} className={inputCls} />
            </label>
            <label className={labelCls}>
              {t("extras.eventImageUrl")}
              <input value={imageUrl} onChange={(e) => setImageUrl(e.target.value)} placeholder="https://example.com" className={inputCls} />
            </label>
            <label className={labelCls}>
              {t("extras.eventStarts")}
              <input type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} className={inputCls} />
            </label>
            <label className={labelCls}>
              {t("extras.eventEnds")}
              <input type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} className={inputCls} />
            </label>
          </div>
          <Button type="submit" className="min-h-11 rounded-full font-semibold" disabled={!title.trim() || !startsAt || create.isPending}>
            <CalendarPlus className="size-4" aria-hidden="true" /> {t("extras.eventCreate")}
          </Button>
        </form>
        </CreateDisclosure>

        <div className="cd-filters mt-5" role="group" aria-label={t("extras.eventsTitle")}>
          {SCOPES.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={scope === item.id}
              onClick={() => setScope(item.id)}
              className="cd-filter"
            >
              {t(item.label)}
            </button>
          ))}
        </div>

        <div className="mt-4">
          {events.isPending ? (
            <LoadingLine />
          ) : events.isError ? (
            <ErrorLine />
          ) : !events.data.items.length ? (
            <EmptyBox>{t("extras.eventEmpty")}</EmptyBox>
          ) : (
            <div className="cd-agenda">
              {agendaMonths(events.data.items as EventItem[], language).map(month => <section key={month.key}>
                {month.label && <h2 className="cd-month-label">{month.label}</h2>}
                <div className="space-y-2">{month.items.map(event => <EventCard key={event.id} event={event} currentUserId={user.id} agenda />)}</div>
              </section>)}
            </div>
          )}
        </div>
      </section>
    </SocialAppShell>
  );
}
