import { createFileRoute } from "@tanstack/react-router";

import { ForgotPasswordLink, OAuthButtons } from "@/components/account/oauth-buttons";
import { PasskeySignInButton } from "@/components/account/passkey-section";
import AuthPageShell from "@/components/auth-page-shell";
import SignInForm from "@/components/sign-in-form";
import { translate } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";

export const Route = createFileRoute("/login")({
  validateSearch: (search) => ({
    returnTo: typeof search.returnTo === "string" ? search.returnTo : undefined,
  }),
  component: RouteComponent,
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.signIn") }] }),
});

function RouteComponent() {
  const { returnTo } = Route.useSearch();

  return (
    <AuthPageShell>
      <SignInForm returnTo={returnTo} />
      <PasskeySignInButton returnTo={returnTo} />
      <OAuthButtons returnTo={returnTo} />
      <ForgotPasswordLink />
    </AuthPageShell>
  );
}
