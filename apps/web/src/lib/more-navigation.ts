import { Activity, CalendarDays, CalendarRange, CircleHelp, Clapperboard, CodeXml, Compass, FolderKanban, Gamepad2, AppWindow, Hourglass, Image, LayoutGrid, MapPin, MessagesSquare, Palette, PenLine, Radio, Rss, Settings, Shield, Sprout, UserRound, Users, UsersRound } from "lucide-react";

import type { MessageKey } from "./i18n";

// The More menu and its editor must present the same destinations and
// grouping. The privileged admin link is still added only by the shell.
export const moreDestinations = [
  { page: "live", to: "/live", label: "nav.live", icon: Radio },
  { page: "daily", to: "/daily", label: "nav.daily", icon: CalendarDays },
  { page: "play", to: "/play", label: "nav.play", icon: Gamepad2 },
  { page: "apps", to: "/apps", label: "botOAuth.title", icon: AppWindow },
  { page: "projects", to: "/projects", label: "nav.projects", icon: FolderKanban },
  { page: "friends", to: "/friends", label: "nav.friends", icon: Users },
  { page: "spaces", to: "/spaces", label: "nav.spaces", icon: MessagesSquare },
  { page: "boards", to: "/boards", label: "nav.boards", icon: LayoutGrid },
  { page: "studio", to: "/studio", label: "nav.studio", icon: Clapperboard },
  { page: "feeds", to: "/feeds", label: "nav.feeds", icon: Rss },
  { page: "events", to: "/events", label: "nav.events", icon: CalendarRange },
  { page: "local", to: "/local", label: "nav.local", icon: MapPin },
  { page: "ask", to: "/ask", label: "nav.ask", icon: CircleHelp },
  { page: "timeCapsule", to: "/time-capsule", label: "nav.timeCapsule", icon: Hourglass },
  { page: "commonGround", to: "/common-ground", label: "nav.commonGround", icon: Sprout },
  { page: "common", to: "/common", label: "beta5.navCommon", icon: UsersRound },
  { page: "media", to: "/media", label: "beta5.navMedia", icon: Image },
  { page: "status", to: "/status", label: "nav.status", icon: Activity },
  { page: "personalize", to: "/personalize", label: "beta5.navPersonalize", icon: Palette },
  { page: "settings", to: "/settings", label: "nav.settings", icon: Settings },
  { page: "developers", to: "/developers", label: "nav.developers", icon: CodeXml },
] as const;

export type MoreDestination = (typeof moreDestinations)[number] | {
  page: "admin"; to: "/admin"; label: "nav.admin"; icon: typeof Shield;
};

export const moreGroups = [
  { title: "nav.groupDiscover", icon: Compass, pages: ["live", "daily", "play", "feeds", "events", "local"] },
  { title: "nav.groupCommunity", icon: Users, pages: ["friends", "spaces", "ask", "commonGround", "common"] },
  { title: "nav.groupCreate", icon: PenLine, pages: ["projects", "boards", "studio", "timeCapsule", "media", "apps"] },
  { title: "nav.groupAccount", icon: UserRound, pages: ["status", "personalize", "settings", "developers", "admin"] },
] satisfies { title: MessageKey; icon: typeof Compass; pages: MoreDestination["page"][] }[];
