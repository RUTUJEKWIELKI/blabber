import { createFileRoute, redirect } from "@tanstack/react-router";

// Keep bookmarks to the retired signup page working without Neon Auth.
export const Route = createFileRoute("/neon-signup")({
  beforeLoad: () => {
    throw redirect({ to: "/register", search: {}, replace: true });
  },
});
