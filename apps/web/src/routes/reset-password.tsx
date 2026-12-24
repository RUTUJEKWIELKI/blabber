import { createFileRoute } from "@tanstack/react-router";

import { ResetPasswordForm } from "@/components/account/password-forms";
import AuthPageShell from "@/components/auth-page-shell";
import { translate } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";

export const Route = createFileRoute("/reset-password")({
  validateSearch: (search) => ({
    token: typeof search.token === "string" ? search.token : undefined,
  }),
  component: RouteComponent,
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.resetPassword") }] }),
});

function RouteComponent() {
  const { token } = Route.useSearch();
  return (
    <AuthPageShell recovery>
      <ResetPasswordForm token={token} />
    </AuthPageShell>
  );
}
