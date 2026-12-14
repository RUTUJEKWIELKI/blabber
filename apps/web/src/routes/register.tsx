import { createFileRoute } from "@tanstack/react-router";

import { OAuthButtons } from "@/components/account/oauth-buttons";
import AuthPageShell from "@/components/auth-page-shell";
import SignUpForm from "@/components/sign-up-form";
import { translate } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";

export const Route = createFileRoute("/register")({
  validateSearch: (search) => ({
    returnTo: typeof search.returnTo === "string" ? search.returnTo : undefined,
  }),
  component: RouteComponent,
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.createAccount") }] }),
});

function RouteComponent() {
  const { returnTo } = Route.useSearch();

  return (
    <AuthPageShell>
      <SignUpForm returnTo={returnTo} />
      <OAuthButtons />
    </AuthPageShell>
  );
}
