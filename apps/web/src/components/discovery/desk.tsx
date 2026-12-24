import { WorkspaceHeading } from "@/components/workspace-heading";
import { useI18n } from "@/lib/i18n";
import { modeLabel, type ModeLabel } from "@/lib/i18n/discovery-desk";
import { ChevronDown } from "lucide-react";
import type { ComponentType, ReactNode, SVGProps } from "react";
import "./desk.css";

type Symbol = ComponentType<SVGProps<SVGSVGElement>>;

/** Short contextual heading, separate from the task switcher so controls wrap on phones. */
export function DiscoveryHeading({ title, subtitle, icon, children }: {
  title: string; subtitle: string; icon: Symbol; children?: ReactNode;
}) {
  return <div className="discovery-heading">
    <WorkspaceHeading title={title} subtitle={subtitle} icon={icon} />
    {children}
  </div>;
}

export function DeskModes<V extends string>({ label, value, options, onChange }: {
  label: string; value: V;
  options: readonly { key: V; label: ModeLabel; count?: number }[];
  onChange: (value: V) => void;
}) {
  const { language, t } = useI18n();
  return <>
    <div className="discovery-select">
      <select aria-label={label} value={value} onChange={(event) => {
        const option = options.find((item) => item.key === event.currentTarget.value);
        if (option) onChange(option.key);
      }}>
        {options.map((option) => <option key={option.key} value={option.key}>
          {modeLabel(language, option.label, t)}{option.count !== undefined ? ` (${option.count})` : ""}
        </option>)}
      </select>
      <ChevronDown aria-hidden="true" size={16} />
    </div>
    <div className="discovery-modes" role="group" aria-label={label}>
    {options.map((option) => (
      <button key={option.key} type="button" aria-pressed={option.key === value}
        onClick={() => onChange(option.key)}>
        <span>{modeLabel(language, option.label, t)}</span>
        {option.count !== undefined && <span className="discovery-mode-count">{option.count}</span>}
      </button>
    ))}
    </div>
  </>;
}
