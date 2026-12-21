import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";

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
  { to: "/spaces", label: "nav.spaces", mark: "spaces" },
  { to: "/ask", label: "nav.ask", mark: "ask" },
  { to: "/friends", label: "nav.friends", mark: "friends" },
] as const;

const marks = {
  spaces: "M5 19v-5l7-7 7 7v5M9 10V6l3-3 3 3v4M10 19v-4h4v4M3 19h18",
  ask: "M20 5H4v12h4v4l5-4h7zM9 9h6m-6 4h3",
  friends: "M9 6a2 2 0 1 0 0 .01m8 2a2 2 0 1 0 0 .01M3 19v-2a4 4 0 0 1 4-4h3a4 4 0 0 1 4 4v2zm11-5h3a4 4 0 0 1 4 4v1h-5",
};

function RoomDoorMark({ mark }: { mark: keyof typeof marks }) {
  return (
    <svg className="room-door-mark" viewBox="0 0 24 24" fill="none" focusable="false" aria-hidden="true">
      <path d={marks[mark]} stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function CommonRoomMasthead() {
  const { t } = useI18n();
  return (
    <header className="room-masthead room-masthead-home">
      <div className="room-masthead-copy">
        <h1 className="room-masthead-title">{t("room.title")}</h1>
        <p>{t("room.intro")}</p>
      </div>
      <RoomMark className="room-masthead-mark" />
      <nav className="room-doors" aria-label={t("room.shortcuts")}>
        {doors.map(({ to, label, mark }) => (
          <Link to={to} key={to} data-door={mark}>
            <span className="room-door-icon"><RoomDoorMark mark={mark} /></span>
            <span>{t(label)}</span>
            <ChevronRight className="room-door-arrow size-3.5 shrink-0" aria-hidden="true" />
          </Link>
        ))}
      </nav>
    </header>
  );
}
