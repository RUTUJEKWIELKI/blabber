import { Button } from "@blabber/ui/components/button";
import { ChevronDown, Plus } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

/**
 * List-first creation (A10): the page shows its content first and the
 * create/settings form lives behind one clearly labelled button.
 * The panel stays mounted while collapsed (hidden) so a half-filled
 * form is not lost when the user peeks at the list and reopens it.
 */
export function CreateDisclosure({
  label,
  children,
  open: openProp,
  onOpenChange,
  className,
  panelClassName,
}: {
  label: string;
  children: ReactNode;
  /** Controlled mode when the page also opens it from an empty state. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
  panelClassName?: string;
}) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = openProp ?? uncontrolledOpen;
  const panelId = useId();
  const setOpen = (next: boolean) => {
    if (openProp === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next);
  };
  return (
    <div className={className}>
      <Button
        type="button"
        variant={open ? "outline" : "default"}
        className="min-h-11 rounded-full font-semibold"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(!open)}
      >
        {open ? (
          <ChevronDown className="size-4 rotate-180" aria-hidden="true" />
        ) : (
          <Plus className="size-4" aria-hidden="true" />
        )}{" "}
        {label}
      </Button>
      <div id={panelId} hidden={!open} className={panelClassName}>
        {children}
      </div>
    </div>
  );
}
