import { createFileRoute } from "@tanstack/react-router";

import { ForgotPasswordForm } from "@/components/account/password-forms";
import AuthPageShell from "@/components/auth-page-shell";
import { translate } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";

export const Route = createFileRoute("/forgot-password")({
  component: RouteComponent,
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.forgotPassword") }] }),
});

function RouteComponent() {
  return (
    <AuthPageShell recovery>
      <ForgotPasswordForm />
    </AuthPageShell>
  );
}
