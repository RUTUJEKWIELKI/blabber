import { AnchoredOverlay } from "@blabber/ui/components/overlay";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { FollowButton } from "@/components/follow-button";
import { RichText } from "@/components/rich-text";
import { UserAvatar } from "@/components/user-avatar";
import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

const OPEN_DELAY_MS = 350;
const CLOSE_DELAY_MS = 180;

/**
 * Profile hover card (Design v3). Opens after a short hover/focus delay
 * so sweeping the pointer across a list does not flash cards, fetches
 * through the shared React Query cache (stale for a minute), and closes
 * on pointer-leave, blur-out or Escape. Touch devices simply follow the
 * wrapped link as before.
 */
export function ProfileHoverCard({
  userId,
  name,
  align = "start",
  children,
}: {
  userId: string;
  name: string;
  align?: "start" | "end";
  children: ReactNode;
}) {
  const { t, formatNumber } = useI18n();
  const [open, setOpen] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const anchorRef = useRef<HTMLSpanElement>(null);

  const profileQuery = useQuery({
    ...trpc.user.profile.queryOptions({ userId }),
    enabled: open,
    staleTime: 60_000,
  });

  useEffect(() => () => window.clearTimeout(timer.current), []);

  function schedule(action: () => void, delay: number) {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(action, delay);
  }

  function dismiss() {
    window.clearTimeout(timer.current);
    setOpen(false);
  }

  const profile = profileQuery.data;

  return (
    <span
      ref={anchorRef}
      className="relative inline-flex min-w-0"
      onPointerEnter={(event) => {
        if (event.pointerType !== "touch") schedule(() => setOpen(true), OPEN_DELAY_MS);
      }}
      onPointerLeave={() => schedule(() => setOpen(false), CLOSE_DELAY_MS)}
      onFocus={(event) => {
        if (event.target.matches(":focus-visible")) schedule(() => setOpen(true), OPEN_DELAY_MS);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          schedule(() => setOpen(false), CLOSE_DELAY_MS);
        }
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") dismiss();
      }}
    >
      {children}
      {/* Portalled + anchored: an absolutely-positioned card inside a
          post card was clipped by its paint containment and painted
          under later posts. Flip/shift keep it in the viewport. */}
      <AnchoredOverlay
        open={open}
        onClose={dismiss}
        anchor={anchorRef}
        side="bottom"
        align={align}
        offset={8}
        role="group"
        aria-label={t("design.hoverProfile", { name })}
        restoreFocus={false}
        onMouseEnter={() => schedule(() => setOpen(true), 0)}
        onMouseLeave={() => schedule(() => setOpen(false), CLOSE_DELAY_MS)}
        className="v3-enter w-80 rounded-2xl border border-border bg-popover text-left text-popover-foreground shadow-(--shadow-popover)"
      >
          {profileQuery.isPending || !profile ? (
            <span className="block p-4 text-sm text-muted-foreground" role="status">
              {profileQuery.isError ? t("extras.loadError") : t("design.loadingProfile")}
            </span>
          ) : (
            <>
              <section className="flex flex-wrap items-center gap-3 p-4 [&>button]:grow">
                <UserAvatar name={profile.name} image={profile.image} />
                <span className="min-w-0 grow basis-24">
                  <Link
                    to="/users/$userId"
                    params={{ userId: profile.id }}
                    className="block truncate rounded-sm font-semibold text-popover-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {profile.name}
                  </Link>
                  {profile.username && (
                    <span className="block truncate text-sm text-muted-foreground">
                      @{profile.username}
                    </span>
                  )}
                </span>
                {!profile.isSelf && (
                  <FollowButton
                    userId={profile.id}
                    name={profile.name}
                    isFollowing={profile.isFollowing}
                    requested={profile.followRequested}
                  />
                )}
              </section>
              {profile.bio && (
                <p className="mb-4 line-clamp-3 px-4 text-sm leading-relaxed wrap-anywhere">
                  <RichText content={profile.bio} mode="snippet" />
                </p>
              )}
              <ul className="flex flex-wrap gap-y-2 border-t border-border bg-muted/40 py-3 text-center wrap-anywhere">
                {([
                  [t("profile.statsPosts"), profile.postCount],
                  [t("profile.statsFollowers"), profile.followerCount],
                  [t("profile.statsFollowing"), profile.followingCount],
                ] as const).map(([label, count]) => count != null && (
                  <li key={label} className="flex max-w-full grow flex-col px-2">
                    <strong className="text-sm font-semibold tabular-nums">{formatNumber(count)}</strong>
                    <small className="text-xs text-muted-foreground">{label}</small>
                  </li>
                ))}
              </ul>
            </>
          )}
      </AnchoredOverlay>
    </span>
  );
}
