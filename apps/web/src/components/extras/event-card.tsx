import { Button } from "@blabber/ui/components/button";
import { useMutation } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CalendarDays, MapPin, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { formatDateTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

import { SharedLine, panelCls, useInvalidate, type PersonUser } from "./shared";

export type EventItem = {
  id: string;
  title: string;
  description: string | null;
  location: string | null;
  startsAt: string;
  endsAt: string | null;
  imageUrl: string | null;
  organizer: PersonUser;
  goingCount: number;
  interestedCount: number;
  myRsvp: "going" | "interested" | "declined" | null;
};

const RSVP_OPTIONS = [
  { status: "going", label: "extras.eventGoing" },
  { status: "interested", label: "extras.eventInterested" },
  { status: "declined", label: "extras.eventDeclined" },
] as const;

export function EventCard({
  event,
  currentUserId,
  shared,
  agenda = false,
}: {
  event: EventItem;
  currentUserId: string;
  shared?: string[];
  agenda?: boolean;
}) {
  const { t, tError, language, formatNumber } = useI18n();
  const invalidate = useInvalidate();
  const rsvp = useMutation(
    trpc.extras.rsvp.mutationOptions({
      onSuccess: async () => {
        toast.success(t("extras.eventRsvpSaved"));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  const remove = useMutation(
    trpc.extras.deleteEvent.mutationOptions({
      onSuccess: async () => {
        toast.success(t("extras.eventDeleted"));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  const mine = event.organizer.id === currentUserId;

  return (
    <article className={panelCls}>
      {event.imageUrl && (
        <img
          src={event.imageUrl}
          alt={t("extras.eventImageAlt")}
          className="mb-4 aspect-[16/10] max-h-56 w-full rounded-xl object-cover"
          loading="lazy"
        />
      )}
      <div className="flex flex-wrap items-start gap-2">
        {agenda && Number.isFinite(Date.parse(event.startsAt)) && <time className="cd-date" dateTime={event.startsAt} aria-hidden="true">
          <small>{new Date(event.startsAt).toLocaleDateString(language, {weekday:"short"})}</small>
          <b>{new Date(event.startsAt).toLocaleDateString(language, {day:"numeric"})}</b>
        </time>}
        <h3 className="min-w-0 flex-1 self-center text-[17px] leading-6 font-semibold break-words">{event.title}</h3>
        {mine && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="min-h-11 min-w-11 text-muted-foreground hover:text-destructive rounded-full font-semibold"
            aria-label={t("extras.eventDelete")}
            disabled={remove.isPending}
            onClick={() => remove.mutate({ eventId: event.id })}
          >
            <Trash2 className="size-4" aria-hidden="true" />
          </Button>
        )}
      </div>
      <SharedLine shared={shared} />
      <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
        <span className="inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5">
          <CalendarDays className="size-4 shrink-0 text-primary-text" aria-hidden="true" />
          <time dateTime={event.startsAt}>{formatDateTime(event.startsAt, language)}</time>
          {event.endsAt && (
            <>
              <span aria-hidden="true">–</span>
              <time dateTime={event.endsAt}>{formatDateTime(event.endsAt, language)}</time>
            </>
          )}
        </span>
        {event.location && (
          <span className="inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <MapPin className="size-4 shrink-0 text-primary-text" aria-hidden="true" /> <span className="min-w-0 [overflow-wrap:anywhere]">{event.location}</span>
          </span>
        )}
      </p>
      {event.description && (
        <p dir="auto" className="mt-2 whitespace-pre-wrap text-sm leading-6 [overflow-wrap:anywhere]">{event.description}</p>
      )}
      <p className="mt-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">
        <Link
          to="/users/$userId"
          params={{ userId: event.organizer.id }}
          className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
        >
          {t("extras.eventOrganizer", { name: event.organizer.name })}
        </Link>
        {" · "}
        {t("extras.eventCounts", {
          going: formatNumber(event.goingCount),
          interested: formatNumber(event.interestedCount),
        })}
      </p>
      <div className="mt-4 flex flex-wrap gap-2 border-t border-border pt-3" role="group" aria-label={event.title}>
        {RSVP_OPTIONS.map((option) => (
          <Button
            key={option.status}
            type="button"
            size="sm"
            variant={event.myRsvp === option.status ? "default" : "outline"}
            className="min-h-11 rounded-full font-semibold"
            aria-pressed={event.myRsvp === option.status}
            disabled={rsvp.isPending}
            onClick={() => rsvp.mutate({ eventId: event.id, status: option.status })}
          >
            {t(option.label)}
          </Button>
        ))}
      </div>
    </article>
  );
}
