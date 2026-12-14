import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

const inputCls =
  "min-h-11 w-full rounded-control border border-control-border bg-card px-3 text-base text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const linkCls =
  "inline-flex min-h-11 items-center rounded-control px-3 text-sm font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/**
 * Landing closed-beta section (Etap Beta 7). When the server reports
 * invite-only registration it shows the waitlist form; otherwise it is a
 * plain note with changelog/help links. Design v3: hairlines, one accent,
 * no decoration.
 */
export function BetaSection({ isSignedIn }: { isSignedIn: boolean }) {
  const { t } = useI18n();
  const config = useQuery(trpc.beta.config.queryOptions());
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  const [result, setResult] = useState<"joined" | "already" | "error" | null>(null);
  const join = useMutation(
    trpc.beta.joinWaitlist.mutationOptions({
      onSuccess: (data) => setResult(data.already ? "already" : "joined"),
      onError: () => setResult("error"),
    }),
  );
  const inviteOnly = config.data?.inviteOnly === true;

  return (
    <section aria-labelledby="beta-title" className="border-t border-border py-12 sm:py-16">
      <p className="text-sm font-semibold tracking-wide text-primary uppercase">
        {t("beta7.landingEyebrow")}
      </p>
      <div className="mt-3 grid items-start gap-8 md:grid-cols-2 md:gap-16">
        <div>
          <h2 id="beta-title" className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
            {t("beta7.landingTitle")}
          </h2>
          <p className="mt-3 max-w-md leading-7 text-muted-foreground">
            {t(inviteOnly ? "beta7.landingBodyInvite" : "beta7.landingBodyOpen")}
          </p>
          <nav aria-label={t("beta7.navHelp")} className="mt-2 flex flex-wrap">
            <Link to="/changelog" className={linkCls}>
              {t("beta7.navChangelog")}
            </Link>
            <Link to="/help" className={linkCls}>
              {t("beta7.navHelp")}
            </Link>
          </nav>
        </div>

        {inviteOnly && !isSignedIn ? (
          result === "joined" || result === "already" ? (
            <p role="status" className="rounded-panel border border-border bg-muted/50 px-4 py-4 leading-7">
              {t(result === "joined" ? "beta7.waitlistJoined" : "beta7.waitlistAlready")}
            </p>
          ) : (
            <form
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                setResult(null);
                join.mutate({ email: email.trim(), note: note.trim() || undefined });
              }}
            >
              <div>
                <label htmlFor="beta-waitlist-email" className="text-sm font-semibold">
                  {t("beta7.waitlistEmail")}
                </label>
                <input
                  id="beta-waitlist-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@example.com"
                  className={`${inputCls} mt-1`}
                />
              </div>
              <div>
                <label htmlFor="beta-waitlist-note" className="text-sm font-semibold">
                  {t("beta7.waitlistNote")}
                </label>
                <input
                  id="beta-waitlist-note"
                  type="text"
                  maxLength={500}
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  className={`${inputCls} mt-1`}
                />
              </div>
              {result === "error" ? (
                <p role="alert" className="text-sm text-destructive">
                  {t("beta7.waitlistError")}
                </p>
              ) : null}
              <button
                type="submit"
                disabled={join.isPending || !email.trim()}
                className="inline-flex min-h-11 items-center rounded-control bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                {t("beta7.waitlistJoin")}
              </button>
            </form>
          )
        ) : null}
      </div>
    </section>
  );
}
