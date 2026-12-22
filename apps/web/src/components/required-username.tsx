import { canonicalUsername, isCanonicalUsername, isReservedUsername, USERNAME_RESERVED_MESSAGE, usernameSchema } from "@blabber/auth/username";
import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { AtSign } from "lucide-react";
import { lazy, Suspense, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

import { authClient, getSessionCached, invalidateSessionCache, leaveViewerSession } from "@/lib/auth-client";
import { useI18n } from "@/lib/i18n";
import { usernameCopy } from "@/lib/i18n/required-username";
import { cachedViewer } from "@/lib/viewer-cache";
import { trpc } from "@/utils/trpc";

const AccountControls = lazy(async () => ({
  default: (await import("./account/account-section")).AccountSecuritySection,
}));

const AppealForm = lazy(async () => ({
  default: (await import("./account/appeal-form")).AppealForm,
}));

type Viewer = { id: string; email?: string | null; name?: string | null; username?: string | null };

/** The protected outlet is not mounted until the server confirms this viewer has a handle. */
export function RequiredUsername({ user, children }: { user: Viewer; children: ReactNode }) {
  const { t, tError, language } = useI18n();
  const copy = usernameCopy(language);
  const router = useRouter();
  const client = useQueryClient();
  // beforeLoad refreshes the authenticated session on entry. Once assigned,
  // the server no longer allows a valid handle to be removed. Existing
  // accounts need not block on another network request to enter the app.
  const sessionReady = isCanonicalUsername(user.username);
  const lookup = useQuery({
    ...trpc.user.myUsername.queryOptions(),
    enabled: query => !sessionReady || (query.state.data?.id === user.id &&
      !isCanonicalUsername(query.state.data.username)),
  });
  const claim = useMutation(trpc.user.claimMyUsername.mutationOptions());
  const [logoutBusy, setLogoutBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const prefilled = useRef(false);
  const [manage, setManage] = useState(false);
  const inFlight = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const titleId = useId();
  const bodyId = useId();
  const hintId = useId();
  const errorId = useId();
  const controlsId = useId();

  // Reject mismatched principals. Prefer the DB response when available;
  // cached null/missing session handles are never treated as proof either way.
  const owner = lookup.data?.id === user.id ? lookup.data : undefined;
  const ready = owner ? isCanonicalUsername(owner.username) : sessionReady;
  const unknown = !owner;
  const denied = lookup.error?.data?.code === "FORBIDDEN";
  // A paused/offline initial lookup cannot complete until connectivity returns.
  const loading = unknown && lookup.isPending && lookup.fetchStatus === "fetching";
  // A legacy non-canonical handle gets its canonical form prefilled, so
  // confirming it is one Enter instead of guessing what the system wants.
  const suggestion = canonicalUsername(owner?.username);
  if (suggestion && !prefilled.current && !input) {
    prefilled.current = true;
    setInput(suggestion);
  }
  useLayoutEffect(() => {
    if (ready || loading) return;
    const element = dialog.current;
    if (!element) return;
    const nativeModal = typeof element.showModal === "function";
    if (!element.open) {
      if (nativeModal) element.showModal();
      else element.open = true;
    }
    const first = () => element.querySelector<HTMLElement>("input,button");
    const keepFocus = (event: FocusEvent) => {
      if (!element.contains(event.target as Node)) first()?.focus();
    };
    if (!nativeModal) document.addEventListener("focusin", keepFocus);
    (field.current ?? first())?.focus();
    return () => {
      document.removeEventListener("focusin", keepFocus);
      if (element.open && nativeModal) element.close();
      else element.open = false;
    };
  }, [ready, loading, unknown]);

  if (ready) return children;

  async function signOut() {
    setLogoutBusy(true);
    setError(null);
    try {
      const result = await authClient.signOut();
      if (result?.error) throw new Error();
      leaveViewerSession();
      await router.navigate({ to: "/" });
    } catch {
      setError(t("profilePage.signOutError"));
    } finally {
      setLogoutBusy(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!owner || inFlight.current || logoutBusy) return;
    // Accept a pasted @handle, but validate ASCII before case folding.
    const parsed = usernameSchema.safeParse(input.trim().replace(/^@/, ""));
    setError(null);
    if (!parsed.success) {
      setError(copy.hint);
      field.current?.focus();
      return;
    }
    const username = parsed.data;
    // Reserved handles cannot be claimed; normalizing a legacy row
    // that already holds one (" Admin " -> "admin") stays allowed.
    if (isReservedUsername(username) && username !== suggestion) {
      setError(t("error.usernameReserved"));
      field.current?.focus();
      return;
    }
    inFlight.current = true;
    try {
      const result = await claim.mutateAsync({ expectedUserId: user.id, username });
      if (cachedViewer(client) !== user.id) return;
      if (result.id !== user.id || !isCanonicalUsername(result.username)) {
        throw new Error();
      }
      // Only a committed response, never optimistic text, unlocks the route.
      await client.cancelQueries({ queryKey: trpc.user.myUsername.queryKey(), exact: true });
      if (cachedViewer(client) !== user.id) return;
      invalidateSessionCache();
      client.setQueryData(trpc.user.myUsername.queryKey(), result);
      void client.invalidateQueries(trpc.user.profile.queryFilter({ userId: user.id }));
      void getSessionCached({ force: true }).then(() => router.invalidate()).catch(() => undefined);
    } catch (reason) {
      // The write may have succeeded even when its response was lost.
      if (cachedViewer(client) !== user.id) return;
      void lookup.refetch();
      const code = (reason as { data?: { code?: string } } | null)?.data?.code;
      if (code === "PRECONDITION_FAILED") {
        invalidateSessionCache();
        void getSessionCached({ force: true }).then(() => router.invalidate()).catch(() => undefined);
      }
      setError(code === "CONFLICT"
        ? ((reason as { message?: string } | null)?.message === USERNAME_RESERVED_MESSAGE
            ? t("error.usernameReserved") : copy.taken)
        : tError(reason));
      field.current?.focus();
    } finally {
      inFlight.current = false;
    }
  }

  if (loading) {
    return (
      <main className="grid min-h-svh place-items-center px-5 text-muted-foreground">
        <div className="space-y-3 text-center">
          <p role="status">{t("common.loading")}</p>
          <Button type="button" variant="ghost" className="min-h-11" disabled={logoutBusy} onClick={() => void signOut()}>
            {t("profilePage.signOut")}
          </Button>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-svh bg-background">
      <dialog ref={dialog} aria-labelledby={titleId} aria-describedby={bodyId} aria-modal="true"
        onCancel={event => event.preventDefault()}
        className="fixed inset-0 z-(--layer-overlay) m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-[30rem] overflow-y-auto overscroll-contain rounded-2xl border border-border bg-card p-5 text-card-foreground shadow-lg backdrop:bg-background/85 sm:p-7">
        <AtSign aria-hidden="true" className="mb-4 size-8 text-primary-text" />
        <h1 id={titleId} className="text-xl font-semibold">{denied ? t("admin.deniedTitle") : unknown ? t("authRoute.loadErrorTitle") : copy.title}</h1>
        <p id={bodyId} className="mt-2 text-sm leading-6 text-muted-foreground">{denied ? tError(lookup.error) : unknown ? t("authRoute.loadErrorBody") : copy.body}</p>
        {unknown ? (
          <Button type="button" className="mt-5 min-h-11" onClick={() => void lookup.refetch()}>{t("common.tryAgain")}</Button>
        ) : (
          <form onSubmit={submit} noValidate className="mt-5 space-y-3">
            <label className="block text-sm font-medium" htmlFor={inputId}>{t("common.username")}</label>
            <div className="flex items-center gap-2 rounded-xl border border-border bg-background px-3 focus-within:ring-2 focus-within:ring-ring">
              <span aria-hidden="true" className="text-muted-foreground">@</span>
              <input ref={field} id={inputId} type="text" required autoComplete="username" autoCapitalize="none" autoCorrect="off"
                spellCheck={false} dir="ltr" readOnly={claim.isPending} value={input}
                onChange={event => { setInput(event.target.value); setError(null); }}
                aria-describedby={error ? hintId + " " + errorId : hintId} aria-invalid={Boolean(error)}
                className="min-h-11 min-w-0 flex-1 bg-transparent text-base outline-none" />
            </div>
            <p id={hintId} className="text-sm text-muted-foreground">{copy.hint}</p>
            <Button className="min-h-11" type="submit" disabled={claim.isPending || logoutBusy}>
              {claim.isPending ? t("common.saving") : t("common.save")}
            </Button>
          </form>
        )}
        {error && <p id={errorId} role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
        {denied && (
          <section aria-label={t("admin.myAppeals")} className="mt-4">
            <Suspense fallback={<p role="status">{t("common.loading")}</p>}><AppealForm /></Suspense>
          </section>
        )}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          <Button type="button" variant="ghost" className="min-h-11" aria-controls={controlsId} aria-expanded={manage}
            onClick={() => setManage(!manage)}>{copy.manage}</Button>
          <Button type="button" variant="ghost" className="min-h-11" disabled={logoutBusy || claim.isPending}
            onClick={() => void signOut()}>{t("profilePage.signOut")}</Button>
        </div>
        <div id={controlsId}>
          {manage && <Suspense fallback={<p role="status">{t("common.loading")}</p>}><AccountControls user={user} /></Suspense>}
        </div>
      </dialog>
    </main>
  );
}
