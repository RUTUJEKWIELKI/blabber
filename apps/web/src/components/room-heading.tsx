import type { ComponentType, ReactNode, SVGProps } from "react";

type RoomHeadingProps = {
  title: string;
  subtitle?: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  actions?: ReactNode;
};

/** A shared masthead for the practical, non-feed areas of the app. */
export function RoomHeading({ title, subtitle, icon: Icon, actions }: RoomHeadingProps) {
  return (
    <header className="room-section-heading">
      <div className="room-section-title">
        <Icon className="size-5 shrink-0 text-primary-text" aria-hidden="true" />
        <h1 className="room-display">{title}</h1>
      </div>
      {subtitle && <p className="room-section-description">{subtitle}</p>}
      {actions && <div className="room-section-actions">{actions}</div>}
    </header>
  );
}
