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
  const { t, language } = useI18n();
  const [open, setOpen] = useState(false);
  const timers = useRef<number[]>([]);
  const anchorRef = useRef<HTMLSpanElement>(null);

  const profileQuery = useQuery({
    ...trpc.user.profile.queryOptions({ userId }),
    enabled: open,
    staleTime: 60_000,
  });

  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach((timer) => window.clearTimeout(timer));
  }, []);

  function schedule(action: () => void, delay: number) {
    timers.current.forEach((timer) => window.clearTimeout(timer));
    timers.current = [window.setTimeout(action, delay)];
  }

  const profile = profileQuery.data;

  return (
    <span
      ref={anchorRef}
      className="relative inline-flex min-w-0"
      onMouseEnter={() => schedule(() => setOpen(true), OPEN_DELAY_MS)}
      onMouseLeave={() => schedule(() => setOpen(false), CLOSE_DELAY_MS)}
      onFocus={() => schedule(() => setOpen(true), OPEN_DELAY_MS)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          schedule(() => setOpen(false), CLOSE_DELAY_MS);
        }
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") setOpen(false);
      }}
    >
      {children}
      {/* Portalled + anchored: an absolutely-positioned card inside a
          post card was clipped by its paint containment and painted
          under later posts. Flip/shift keep it in the viewport. */}
      <AnchoredOverlay
        open={open}
        onClose={() => setOpen(false)}
        anchor={anchorRef}
        side="bottom"
        align={align}
        offset={8}
        role="group"
        aria-label={t("design.hoverProfile", { name })}
        restoreFocus={false}
        onMouseEnter={() => schedule(() => setOpen(true), 0)}
        onMouseLeave={() => schedule(() => setOpen(false), CLOSE_DELAY_MS)}
        className="v3-enter block w-72 rounded-[16px] border border-border bg-popover p-4 text-left text-popover-foreground shadow-(--shadow-popover)"
      >
          {profileQuery.isPending || !profile ? (
            <span className="block text-sm text-muted-foreground" role="status">
              {t("design.loadingProfile")}
            </span>
          ) : (
            <>
              <span className="flex items-start gap-3">
                <UserAvatar name={profile.name} image={profile.image} size="lg" />
                <span className="min-w-0 flex-1">
                  <Link
                    to="/users/$userId"
                    params={{ userId: profile.id }}
                    className="block truncate rounded-sm text-[15px] leading-5 font-semibold text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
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
                  />
                )}
              </span>
              {profile.bio && (
                <span className="mt-3 line-clamp-3 block text-[15px] leading-[1.45] font-normal text-foreground">
                  <RichText content={profile.bio} mode="snippet" />
                </span>
              )}
              <span className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
                <span>{t("count.posts", { count: profile.postCount })}</span>
                <span>{t("count.followers", { count: profile.followerCount })}</span>
                <span>{new Intl.NumberFormat(language).format(profile.followingCount)} {t("profile.statsFollowing")}</span>
              </span>
            </>
          )}
      </AnchoredOverlay>
    </span>
  );
}
