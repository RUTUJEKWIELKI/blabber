import { createFileRoute, redirect } from "@tanstack/react-router";

// Keep the old unqualified shortcut (command palette, saved start page,
// links in older builds). The auth parent resolves the account first.
export const Route = createFileRoute("/_auth/profile/")({
  beforeLoad: ({ context }) => {
    throw redirect({
      to: "/profile/$profileId",
      params: { profileId: context.session.data!.user.id },
      replace: true,
    });
  },
});
