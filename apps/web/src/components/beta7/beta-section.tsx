import { HStack } from "@astryxdesign/core/Stack";
import { useMutation } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import {
  AccessLink,
  type LandingAccess,
  primaryAction,
  SignInLink,
  textAction,
} from "@/components/landing/landing-actions";
import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

const inputClass =
  "mt-1 min-h-12 w-full rounded-lg border border-control-border bg-card px-3 text-base font-normal text-foreground";

function Waitlist() {
  const { t } = useI18n();
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  const join = useMutation(trpc.beta.joinWaitlist.mutationOptions());

  if (join.isSuccess) {
    return (
      <p role="status" className="border-s-2 border-primary ps-4 text-base leading-relaxed">
        {t(join.data.already ? "beta7.waitlistAlready" : "beta7.waitlistJoined")}
      </p>
    );
  }

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (join.isPending || !email.trim()) return;
        join.mutate({ email: email.trim(), note: note.trim() || undefined });
      }}
    >
      <label htmlFor="beta-waitlist-email" className="text-sm font-semibold">
        {t("beta7.waitlistEmail")}
        <input
          id="beta-waitlist-email"
          type="email"
          required
          maxLength={254}
          autoComplete="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          className={inputClass}
        />
      </label>
      <label htmlFor="beta-waitlist-note" className="text-sm font-semibold">
        {t("beta7.waitlistNote")}
        <input
          id="beta-waitlist-note"
          type="text"
          maxLength={500}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          className={inputClass}
        />
      </label>
      {join.isError && <p role="alert" className="text-sm text-destructive">{t("beta7.waitlistError")}</p>}
      <button
        type="submit"
        disabled={join.isPending || !email.trim()}
        aria-busy={join.isPending}
        className={`${primaryAction} justify-self-start disabled:opacity-60`}
      >
        {t("beta7.waitlistJoin")}
      </button>
    </form>
  );
}

const bodyCopy = {
  invite: "beta7.landingBodyInvite",
  open: "beta7.landingBodyOpen",
  unknown: "beta7.landingBodyUnknown",
  member: "beta7.landingBodyMember",
} as const;

export function BetaSection({ access }: { access: LandingAccess }) {
  const { t } = useI18n();

  return (
    <section
      id="jak-to-dziala"
      tabIndex={-1}
      aria-labelledby="beta-title"
      className="grid grid-cols-1 items-center gap-8 border-y border-foreground/20 py-12 md:grid-cols-2 md:py-16 lg:gap-16 lg:py-20"
    >
      <header>
        <p className="font-mono text-xs font-semibold tracking-widest text-primary-text uppercase">
          {t("beta7.landingEyebrow")}
        </p>
        <h2 id="beta-title" className="mt-3 text-3xl leading-tight font-bold tracking-tight text-balance sm:text-4xl xl:text-5xl">
          {t(access === "member" ? "beta7.landingTitleMember" : "beta7.landingTitle")}
        </h2>
        {access !== "pending" && (
          <p className="mt-4 max-w-md text-base leading-relaxed text-pretty text-foreground/80">
            {t(bodyCopy[access])}
          </p>
        )}
        {access === "invite" && (
          <Link to="/register" search={{ returnTo: undefined }} className={`${textAction} mt-3 underline`}>
            {t("beta7.haveInvite")}
          </Link>
        )}
      </header>

      {access === "invite" ? (
        <Waitlist />
      ) : access !== "pending" && (
        <HStack className="md:justify-self-end" wrap="wrap" align="center" gap={5}>
          <AccessLink access={access} showArrow />
          {access !== "member" && <SignInLink />}
        </HStack>
      )}
    </section>
  );
}
