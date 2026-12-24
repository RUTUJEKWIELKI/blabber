"use client";

/**
 * Reusable overlay primitives. See lib/overlay.ts for the root-cause
 * write-up (containment/stacking) and the layer scale.
 *
 * - `OverlayPortal` — portal to <body>, or into the native
 *   fullscreen element while fullscreen is active.
 * - `AnchoredOverlay` — fixed-position popover/menu/picker anchored
 *   to an element (or a point, for context menus): flip, shift,
 *   viewport padding, reposition on scroll/resize, outside-click and
 *   Escape through a shared stack (nested overlays close top-first),
 *   arrow-key navigation over `[data-overlay-item]`, focus restore.
 * - `ModalOverlay` — portal backdrop + dialog panel (bottom sheet on
 *   small screens when `sheet`), focus trap, scroll lock.
 *
 * Existing dialogs that already manage focus with their own hook can
 * simply wrap their markup in `OverlayPortal` to escape clipping
 * ancestors without changing behaviour.
 */

import * as React from "react";
import { createPortal } from "react-dom";

import { cn } from "@blabber/ui/lib/utils";
import {
  computeOverlayPosition,
  getOverlayContainer,
  overlayZIndex,
  type OverlayAlign,
  type OverlayPosition,
  type OverlayRect,
  type OverlaySide,
} from "@blabber/ui/lib/overlay";

/* ------------------------------------------------------------------ */
/* Portal container (fullscreen-aware)                                 */
/* ------------------------------------------------------------------ */

export function useOverlayContainer(): HTMLElement | null {
  // Synchronous initial value: dialog hooks (focus trap, autofocus)
  // run their effects right after first render and must already find
  // the portalled panel in the DOM.
  const [container, setContainer] = React.useState<HTMLElement | null>(() =>
    typeof document === "undefined" ? null : getOverlayContainer(),
  );
  React.useEffect(() => {
    const update = () => setContainer(getOverlayContainer());
    update();
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);
  return container;
}

export function OverlayPortal({ children }: { children: React.ReactNode }) {
  const container = useOverlayContainer();
  if (!container) return null;
  return createPortal(children, container);
}

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = React.useState(
    () => typeof window !== "undefined" && window.matchMedia?.(query).matches === true,
  );
  React.useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const list = window.matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener?.("change", update);
    return () => list.removeEventListener?.("change", update);
  }, [query]);
  return matches;
}

/* ------------------------------------------------------------------ */
/* Overlay stack: nested Escape / outside-click coordination           */
/* ------------------------------------------------------------------ */

export type OverlayStackEntry = {
  id: number;
  element: () => HTMLElement | null;
  anchor: () => Element | null;
  onClose: () => void;
  closeOnEscape: boolean;
  closeOnOutside: boolean;
};

const stack: OverlayStackEntry[] = [];
let nextId = 1;
let listenersInstalled = false;

function onStackKeyDown(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.defaultPrevented) return;
  // Only the topmost overlay reacts; capture + stopPropagation keeps
  // parent dialogs / fullscreen handlers from also closing.
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    const entry = stack[i]!;
    if (!entry.closeOnEscape) continue;
    event.preventDefault();
    event.stopPropagation();
    entry.onClose();
    return;
  }
}

function onStackPointerDown(event: PointerEvent) {
  const target = event.target as Node | null;
  if (!target) return;
  // Find the topmost overlay the press lands in (its panel or its
  // anchor/trigger — trigger clicks toggle, they are not "outside").
  // Everything above it is dismissed; it and its parents stay open.
  let keepUpTo = -1;
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    const entry = stack[i]!;
    const panel = entry.element();
    const anchor = entry.anchor();
    if ((panel && panel.contains(target)) || (anchor && anchor.contains(target))) {
      keepUpTo = i;
      break;
    }
  }
  for (let i = stack.length - 1; i > keepUpTo; i -= 1) {
    const entry = stack[i]!;
    if (entry.closeOnOutside) entry.onClose();
  }
}

/**
 * Register an overlay managed elsewhere (e.g. useModal dialogs) in
 * the shared stack so Escape/outside handling stays top-first
 * across anchored popovers and modal dialogs alike.
 */
export function registerOverlay(entry: Omit<OverlayStackEntry, "id">): { depth: number; isTop: () => boolean; unregister: () => void } {
  const id = nextId++;
  const depth = stack.length;
  stack.push({ ...entry, id });
  if (!listenersInstalled) {
    listenersInstalled = true;
    document.addEventListener("keydown", onStackKeyDown, true);
    document.addEventListener("pointerdown", onStackPointerDown, true);
  }
  return {
    depth,
    isTop: () => stack.at(-1)?.id === id,
    unregister: () => {
      const index = stack.findIndex((item) => item.id === id);
      if (index >= 0) stack.splice(index, 1);
      if (stack.length === 0 && listenersInstalled) {
        listenersInstalled = false;
        document.removeEventListener("keydown", onStackKeyDown, true);
        document.removeEventListener("pointerdown", onStackPointerDown, true);
      }
    },
  };
}

/** Test/diagnostic helper: number of currently registered overlays. */
export function overlayStackDepth(): number {
  return stack.length;
}

/* ------------------------------------------------------------------ */
/* Anchored overlay                                                    */
/* ------------------------------------------------------------------ */

export type OverlayAnchor =
  | React.RefObject<Element | null>
  | Element
  | { x: number; y: number }
  | null
  | undefined;

function resolveAnchorElement(anchor: OverlayAnchor): Element | null {
  if (!anchor) return null;
  if (anchor instanceof Element) return anchor;
  if ("current" in anchor) return anchor.current;
  return null;
}

function anchorRect(anchor: OverlayAnchor): OverlayRect | null {
  if (!anchor) return null;
  if (!(anchor instanceof Element) && !("current" in anchor)) {
    const { x, y } = anchor;
    return { top: y, left: x, right: x, bottom: y, width: 0, height: 0 };
  }
  const element = resolveAnchorElement(anchor);
  if (!element || !element.isConnected) return null;
  const rect = element.getBoundingClientRect();
  return {
    top: rect.top,
    left: rect.left,
    right: rect.right,
    bottom: rect.bottom,
    width: rect.width,
    height: rect.height,
  };
}

const ITEM_SELECTOR = "[data-overlay-item]:not([disabled]):not([aria-disabled='true'])";

export type AnchoredOverlayProps = {
  open: boolean;
  onClose: () => void;
  anchor: OverlayAnchor;
  side?: OverlaySide;
  align?: OverlayAlign;
  offset?: number;
  padding?: number;
  role?: string;
  id?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
  /** Focus first `[data-overlay-item]` (or the panel) on open. */
  autoFocus?: boolean;
  /** Return focus to the anchor / previously focused element. */
  restoreFocus?: boolean;
  closeOnOutside?: boolean;
  closeOnEscape?: boolean;
  /** Panel width follows the anchor width (suggestions, panels). */
  matchAnchorWidth?: boolean;
  onMouseEnter?: React.MouseEventHandler<HTMLDivElement>;
  onMouseLeave?: React.MouseEventHandler<HTMLDivElement>;
};

export function AnchoredOverlay({
  open,
  onClose,
  anchor,
  side = "bottom",
  align = "start",
  offset,
  padding,
  role = "dialog",
  id,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  className,
  style,
  children,
  autoFocus = false,
  restoreFocus = true,
  closeOnOutside = true,
  closeOnEscape = true,
  matchAnchorWidth = false,
  onMouseEnter,
  onMouseLeave,
}: AnchoredOverlayProps) {
  const panelRef = React.useRef<HTMLDivElement>(null);
  const [position, setPosition] = React.useState<OverlayPosition | null>(null);
  const [depth, setDepth] = React.useState(0);
  const onCloseRef = React.useRef(onClose);
  onCloseRef.current = onClose;
  const anchorRef = React.useRef(anchor);
  anchorRef.current = anchor;
  const skipRestoreRef = React.useRef(false);

  const reposition = React.useCallback(() => {
    const panel = panelRef.current;
    const rect = anchorRect(anchorRef.current);
    if (!panel || !rect) return;
    // scrollHeight is the natural content height even while maxHeight
    // caps the panel, which is what the flip decision needs.
    const naturalHeight = Math.max(panel.scrollHeight, panel.offsetHeight);
    const width = matchAnchorWidth ? rect.width : panel.offsetWidth;
    setPosition(
      computeOverlayPosition({
        anchor: rect,
        size: { width, height: naturalHeight },
        viewport: { width: window.innerWidth, height: window.innerHeight },
        side,
        align,
        offset,
        padding,
      }),
    );
  }, [side, align, offset, padding, matchAnchorWidth]);

  // Stack registration (nested Escape / outside handling + depth).
  // Layout effect so the depth-based z-index is right before paint.
  React.useLayoutEffect(() => {
    if (!open) return;
    const { depth: registeredDepth, unregister } = registerOverlay({
      element: () => panelRef.current,
      anchor: () => resolveAnchorElement(anchorRef.current),
      onClose: () => onCloseRef.current(),
      closeOnEscape,
      closeOnOutside,
    });
    setDepth(registeredDepth);
    return unregister;
  }, [open, closeOnEscape, closeOnOutside]);

  // Initial measure + follow scroll/resize (capture: any scroll
  // container between anchor and viewport counts).
  React.useLayoutEffect(() => {
    if (!open) {
      setPosition(null);
      return;
    }
    reposition();
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(reposition);
    };
    window.addEventListener("scroll", schedule, true);
    window.addEventListener("resize", schedule);
    window.visualViewport?.addEventListener("resize", schedule);
    window.visualViewport?.addEventListener("scroll", schedule);
    const observer =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
    if (observer && panelRef.current) observer.observe(panelRef.current);
    const anchorElement = resolveAnchorElement(anchorRef.current);
    if (observer && anchorElement) observer.observe(anchorElement);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
      window.visualViewport?.removeEventListener("resize", schedule);
      window.visualViewport?.removeEventListener("scroll", schedule);
      observer?.disconnect();
    };
  }, [open, reposition]);

  // Focus in / restore out.
  React.useEffect(() => {
    if (!open) return;
    skipRestoreRef.current = false;
    const previous = document.activeElement as HTMLElement | null;
    return () => {
      if (!restoreFocus || skipRestoreRef.current) return;
      const anchorElement = resolveAnchorElement(anchorRef.current);
      const target =
        anchorElement instanceof HTMLElement && anchorElement.isConnected
          ? anchorElement
          : previous && document.contains(previous)
            ? previous
            : null;
      // Only reclaim focus when it is inside the closing panel or
      // nowhere (body) — never steal it from somewhere the user
      // already moved to (e.g. an outside click on another control).
      const active = document.activeElement;
      if (target && (!active || active === document.body || panelRef.current?.contains(active))) {
        target.focus?.({ preventScroll: true });
      }
    };
  }, [open, restoreFocus]);

  // A freshly portalled panel is deliberately visibility:hidden until
  // its anchor has been measured. Browsers will not focus a hidden
  // input; only attempt autofocus once visible, not on every reposition.
  const positioned = position !== null;
  React.useEffect(() => {
    if (!open || !autoFocus || !positioned) return;
    const panel = panelRef.current;
    const first =
      panel?.querySelector<HTMLElement>("[data-overlay-autofocus]") ??
      panel?.querySelector<HTMLElement>(ITEM_SELECTOR);
    (first ?? panel)?.focus({ preventScroll: true });
  }, [open, autoFocus, positioned]);

  if (!open) return null;

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    const typing =
      target.isContentEditable ||
      target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "SELECT";
    if (event.key === "Tab") {
      // Non-modal: Tab moves on and dismisses, without yanking focus
      // back to the anchor first.
      skipRestoreRef.current = true;
      onCloseRef.current();
      return;
    }
    if (typing) return;
    const items = [...(panelRef.current?.querySelectorAll<HTMLElement>(ITEM_SELECTOR) ?? [])];
    if (!items.length) return;
    const index = items.indexOf(document.activeElement as HTMLElement);
    let next: number | null = null;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      next = index < 0 ? 0 : (index + 1) % items.length;
    } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      next = index < 0 ? items.length - 1 : (index - 1 + items.length) % items.length;
    } else if (event.key === "Home") {
      next = 0;
    } else if (event.key === "End") {
      next = items.length - 1;
    }
    if (next !== null) {
      event.preventDefault();
      items[next]?.focus({ preventScroll: true });
      items[next]?.scrollIntoView?.({ block: "nearest" });
    }
  }

  const anchorWidth = matchAnchorWidth ? anchorRect(anchor)?.width : undefined;

  return (
    <OverlayPortal>
      <div
        ref={panelRef}
        id={id}
        role={role}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        data-overlay=""
        data-side={position?.side ?? side}
        data-align={align}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
        className={cn("fixed overflow-y-auto overscroll-contain outline-none", className)}
        style={{
          ...style,
          top: position?.top ?? 0,
          left: position?.left ?? 0,
          width: anchorWidth,
          maxWidth: position ? position.maxWidth : undefined,
          maxHeight: position ? position.maxHeight : undefined,
          zIndex: overlayZIndex(depth),
          visibility: position ? undefined : "hidden",
        }}
      >
        {children}
      </div>
    </OverlayPortal>
  );
}

/* ------------------------------------------------------------------ */
/* Modal overlay (dialog / bottom sheet)                               */
/* ------------------------------------------------------------------ */

let scrollLocks = 0;
const lockedOverflow = new Map<HTMLElement, string>();

/** One shared lock for nested dialogs, including desktop's main scrolling pane. */
export function lockOverlayScroll(): () => void {
  if (scrollLocks === 0) {
    for (const element of [document.body, ...document.querySelectorAll<HTMLElement>("[data-overlay-scroll-lock]")]) {
      lockedOverflow.set(element, element.style.overflow);
      element.style.overflow = "hidden";
    }
  }
  scrollLocks += 1;
  let unlocked = false;
  return () => {
    if (unlocked) return;
    unlocked = true;
    scrollLocks = Math.max(0, scrollLocks - 1);
    if (scrollLocks === 0) {
      for (const [element, previous] of lockedOverflow) element.style.overflow = previous;
      lockedOverflow.clear();
    }
  };
}

const FOCUSABLE = 'a[href], button:not(:disabled), textarea:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), summary, [tabindex]:not([tabindex="-1"])';

export function overlayFocusables(panel: HTMLElement): HTMLElement[] {
  return [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(node => {
    if (node.tabIndex < 0 && node.tagName !== "SUMMARY") return false;
    if (node.matches(":disabled") || node.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
    for (let ancestor: HTMLElement | null = node; ancestor && ancestor !== panel; ancestor = ancestor.parentElement) {
      const style = getComputedStyle(ancestor);
      if (style.display === "none" || style.visibility === "hidden") return false;
      if (ancestor.tagName === "DETAILS" && !ancestor.hasAttribute("open") && ancestor.querySelector(":scope > summary") !== node) return false;
    }
    return true;
  });
}

export type ModalOverlayProps = {
  open: boolean;
  onClose: () => void;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  /** Panel classes. */
  className?: string;
  backdropClassName?: string;
  /** Bottom sheet on small screens, centered dialog above. */
  sheet?: boolean;
  children: React.ReactNode;
};

export function ModalOverlay({
  open,
  onClose,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  className,
  backdropClassName,
  sheet = false,
  children,
}: ModalOverlayProps) {
  const panelRef = React.useRef<HTMLDivElement>(null);
  const [depth, setDepth] = React.useState(0);
  const top = React.useRef<() => boolean>(() => false);
  const backdropPress = React.useRef(false);
  const onCloseRef = React.useRef(onClose);
  onCloseRef.current = onClose;

  React.useLayoutEffect(() => {
    if (!open) return;
    const { depth: registeredDepth, unregister, isTop } = registerOverlay({
      element: () => panelRef.current,
      anchor: () => null,
      onClose: () => onCloseRef.current(),
      closeOnEscape: true,
      // Backdrop click handles dismissal; a press inside a nested
      // overlay above this modal must not close the modal.
      closeOnOutside: false,
    });
    top.current = isTop;
    setDepth(registeredDepth);
    const unlock = lockOverlayScroll();
    const previous = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) {
      const first =
        overlayFocusables(panel).find(node => node.hasAttribute("data-overlay-autofocus")) ??
        overlayFocusables(panel)[0];
      (first ?? panel).focus?.({ preventScroll: true });
    }
    return () => {
      const restore = isTop();
      unregister();
      unlock();
      if (restore && previous && document.contains(previous)) {
        previous.focus?.({ preventScroll: true });
      }
    };
  }, [open]);

  if (!open) return null;

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Tab" || event.defaultPrevented || !top.current()) return;
    const panel = panelRef.current;
    if (!panel) return;
    const items = overlayFocusables(panel);
    if (!items.length) { event.preventDefault(); panel.focus(); return; }
    const first = items[0]!;
    const last = items[items.length - 1]!;
    const active = document.activeElement;
    if (event.shiftKey && (active === first || !panel.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !panel.contains(active))) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <OverlayPortal>
      <div
        data-overlay-backdrop=""
        className={cn(
          "fixed inset-0 flex justify-center bg-scrim",
          sheet
            ? "items-end p-0 sm:items-center sm:p-6"
            : "items-end p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:items-center",
          backdropClassName,
        )}
        style={{ zIndex: overlayZIndex(depth) }}
        onPointerDown={(event) => { backdropPress.current = event.target === event.currentTarget; }}
        onClick={(event) => {
          if (top.current() && (backdropPress.current || event.detail === 0) && event.target === event.currentTarget) onCloseRef.current();
          backdropPress.current = false;
        }}
      >
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledBy}
          data-overlay=""
          tabIndex={-1}
          onKeyDown={onKeyDown}
          className={cn(
            // Flex column capped by the viewport: only the content
            // region below scrolls, the panel itself never grows
            // past the screen or pushes actions below the fold.
            "flex max-h-[calc(100dvh-2rem)] w-full flex-col overflow-hidden outline-none sm:max-h-[92dvh]",
            sheet &&
              "rounded-t-(--radius-dialog) pb-[calc(1rem+var(--safe-bottom))] sm:rounded-(--radius-dialog) sm:pb-0",
            className,
          )}
        >
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
        </div>
      </div>
    </OverlayPortal>
  );
}
