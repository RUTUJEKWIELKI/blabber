import { createFileRoute } from "@tanstack/react-router";

import { OAuthButtons } from "@/components/account/oauth-buttons";
import AuthPageShell from "@/components/auth-page-shell";
import SignUpForm from "@/components/sign-up-form";
import { translate } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";

export const Route = createFileRoute("/register")({
  validateSearch: (search): { returnTo?: string; invite?: string } => ({
    returnTo: typeof search.returnTo === "string" ? search.returnTo : undefined,
    invite: typeof search.invite === "string" ? search.invite : undefined,
  }),
  component: RouteComponent,
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.createAccount") }] }),
});

function RouteComponent() {
  const { returnTo, invite } = Route.useSearch();

  return (
    <AuthPageShell registration>
      <SignUpForm returnTo={returnTo} inviteCode={invite} />
      <OAuthButtons returnTo={returnTo} />
    </AuthPageShell>
  );
}
