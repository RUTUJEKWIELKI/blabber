import { registerOverlay } from "@blabber/ui/components/overlay";
import { useEffect, useRef } from "react";

const FOCUSABLE =
  'a[href], button:not(:disabled), textarea:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), [tabindex]:not([tabindex="-1"])';

/**
 * Shared modal behaviour: Escape to close, Tab focus trap, body scroll
 * lock, initial focus and focus restore on close.
 *
 * `onClose` is read through a ref on purpose: parents pass inline
 * callbacks whose identity changes on every render, and depending on it
 * would re-run the effect while the dialog is open — restoring focus to
 * the trigger and yanking it back to the first control mid-interaction
 * (e.g. when a background query invalidates and the parent re-renders).
 *
 * Attach the returned ref to the dialog element.
 */
export function useModal<T extends HTMLElement = HTMLDivElement>(
  open: boolean,
  onClose: () => void,
) {
  const ref = useRef<T>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const node = ref.current;
    const previous = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const focusables = () => [...(node?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
    // Don't steal focus from a control the dialog itself autofocused
    // (e.g. the command palette input) when it is already inside.
    if (!node?.contains(document.activeElement)) {
      (focusables()[0] ?? node)?.focus?.();
    }

    // Escape goes through the shared overlay stack so it closes only
    // the topmost surface (a menu/popover above this dialog first,
    // this dialog before a popover below it). Backdrop clicks are
    // handled by each dialog's own markup, hence closeOnOutside off.
    const { unregister } = registerOverlay({
      element: () => ref.current,
      anchor: () => null,
      onClose: () => onCloseRef.current(),
      closeOnEscape: true,
      closeOnOutside: false,
    });

    function onKey(event: KeyboardEvent) {
      if (event.key !== "Tab" || !node) return;
      const items = focusables();
      if (!items.length) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !node.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !node.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => {
      unregister();
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
      if (previous && document.contains(previous)) previous.focus?.();
    };
  }, [open ]);

  return ref;
}

/** True when the event target is a text-entry control (typing). */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT"
  );
}
