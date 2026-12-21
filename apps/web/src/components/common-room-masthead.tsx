import { Link } from "@tanstack/react-router";
import { ArrowUpRight, CircleHelp, Shapes, UsersRound } from "lucide-react";

import { useI18n } from "@/lib/i18n";

export function RoomMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 96 96" fill="none" aria-hidden="true" focusable="false" className={className}>
      <path d="M7 7h17M7 7v17M89 89H72m17 0V72" stroke="currentColor" strokeWidth="2" />
      <path d="M18 45c0-13 9-22 22-22h13c13 0 22 9 22 22s-9 22-22 22H37l-12 8 2-12c-6-4-9-10-9-18Z" stroke="currentColor" strokeWidth="3" />
      <path d="M35 41h24m-24 9h15m17-26 8-7m1 18 10-2m-5 24 7 4" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

const doors = [
  { to: "/spaces", label: "nav.spaces", Icon: Shapes },
  { to: "/ask", label: "nav.ask", Icon: CircleHelp },
  { to: "/friends", label: "nav.friends", Icon: UsersRound },
] as const;

export function CommonRoomMasthead() {
  const { t } = useI18n();
  return (
    <header className="room-masthead">
      <div className="room-masthead-copy">
        <h1 className="room-masthead-title">{t("room.title")}</h1>
        <p>{t("room.intro")}</p>
      </div>
      <RoomMark className="room-masthead-mark" />
      <nav className="room-doors" aria-label={t("room.shortcuts")}>
        {doors.map(({ to, label, Icon }) => (
          <Link to={to} key={to}>
            <Icon className="size-4 shrink-0" aria-hidden="true" />
            <span>{t(label)}</span>
            <ArrowUpRight className="room-door-arrow size-3.5 shrink-0" aria-hidden="true" />
          </Link>
        ))}
      </nav>
    </header>
  );
}
