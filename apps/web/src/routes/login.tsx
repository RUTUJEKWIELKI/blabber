import { createFileRoute } from "@tanstack/react-router";

import AuthPageShell from "@/components/auth-page-shell";
import SignInForm from "@/components/sign-in-form";

export const Route = createFileRoute("/login")({
  validateSearch: (search) => ({
    returnTo: typeof search.returnTo === "string" ? search.returnTo : undefined,
  }),
  component: RouteComponent,
  head: () => ({ meta: [{ title: "Sign in | Incommon" }] }),
});

function RouteComponent() {
  const { returnTo } = Route.useSearch();

  return (
    <AuthPageShell>
      <SignInForm returnTo={returnTo} />
    </AuthPageShell>
  );
}
