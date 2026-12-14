import { toast } from "sonner";

/**
 * Toast with an Undo action (Design v3). The destructive/quieting action
 * has already happened through its normal API; `onUndo` calls the
 * matching restore endpoint (post.unhide, chat settings archived:false…)
 * where one exists. Longer duration than a plain toast so the action is
 * reachable by keyboard and touch.
 */
export function undoToast({
  message,
  undoLabel,
  onUndo,
}: {
  message: string;
  undoLabel: string;
  onUndo: () => void;
}): void {
  toast.success(message, {
    duration: 8000,
    action: {
      label: undoLabel,
      onClick: onUndo,
    },
  });
}
