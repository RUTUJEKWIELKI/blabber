import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import "./creator-desk.css";

/** One understated masthead for reading and publishing workspaces. */
export function CreatorDeskHeader({ icon: Icon, title, description, actions }: {
  icon: LucideIcon; title: string; description?: string; actions?: ReactNode;
}) {
  return <header className="creator-mast">
    <div className="creator-mast-icon" aria-hidden="true"><Icon size={22} strokeWidth={1.7}/></div>
    <div className="creator-mast-copy"><h1>{title}</h1>{description && <p>{description}</p>}</div>
    {actions && <div className="creator-mast-actions">{actions}</div>}
  </header>;
}
