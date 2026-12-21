import { createFileRoute, redirect } from "@tanstack/react-router";

// Author links in older clients, notifications and bookmarks remain valid.
export const Route = createFileRoute("/_auth/users/$userId")({
  beforeLoad: ({ params }) => {
    throw redirect({
      to: "/profile/$profileId",
      params: { profileId: params.userId },
      replace: true,
    });
  },
});
