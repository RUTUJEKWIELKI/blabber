import { Maximize, Minimize } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Shared fullscreen behaviour for editors and threads.
 *
 * The element itself is never moved in the DOM and never remounted:
 * entering fullscreen only adds fixed-position classes to the same node
 * (plus a native `requestFullscreen()` attempt on that node), so drafts,
 * attachments and scroll state inside it survive the switch. A portal
 * would remount the subtree and lose exactly that state.
 *
 * Native fullscreen is best-effort. Where it is unavailable or rejected
 * (iPhone Safari has no element fullscreen, iframes without
 * `allowfullscreen`, permission policies), the fixed overlay alone is
 * the fullscreen: whole viewport, above the app navigation, Escape
 * exits, background scroll is locked, and scroll position + focus are
 * restored on exit. `fullscreenchange` keeps state in sync when the
 * browser exits native fullscreen itself (Esc, system gesture) — the
 * previous per-component code never listened for it, so after Esc the
 * UI stayed stuck in its fixed overlay with a dead toggle button.
 */

export type FullscreenMode = "off" | "overlay" | "native";

/** Classes that make the element cover the whole viewport. */
export const FULLSCREEN_CLASS = "fixed inset-0 z-(--layer-fullscreen) h-dvh w-full";

export function useFullscreen<T extends HTMLElement = HTMLDivElement>() {
  const ref = useRef<T | null>(null);
  const [mode, setMode] = useState<FullscreenMode>("off");
  const modeRef = useRef(mode);
  modeRef.current = mode;
  // Invalidates a pending enter() when the user exits before the native
  // request resolves, so fullscreen cannot pop back on after closing.
  const generationRef = useRef(0);
  const restoreRef = useRef<{ scrollX: number; scrollY: number; focus: Element | null } | null>(
    null,
  );

  const isFullscreen = mode !== "off";

  const enter = useCallback(async () => {
    if (modeRef.current !== "off") return;
    const generation = ++generationRef.current;
    restoreRef.current = {
      scrollX: window.scrollX,
      scrollY: window.scrollY,
      focus: document.activeElement,
    };
    // Overlay first: instant, and the fallback where native is denied.
    setMode("overlay");
    const element = ref.current;
    if (!element || typeof element.requestFullscreen !== "function") return;
    try {
      await element.requestFullscreen();
      if (generationRef.current !== generation) {
        // Exited while the request was in flight.
        if (document.fullscreenElement === element) await document.exitFullscreen().catch(() => undefined);
        return;
      }
      if (document.fullscreenElement === element) setMode("native");
    } catch {
      // Stay in the overlay; it is a complete fullscreen on its own.
    }
  }, []);

  const exit = useCallback(async () => {
    if (modeRef.current === "off") return;
    generationRef.current += 1;
    if (document.fullscreenElement && document.fullscreenElement === ref.current) {
      try {
        await document.exitFullscreen();
        // fullscreenchange flips the mode and restores scroll/focus.
        return;
      } catch {
        // Fall through and close the overlay ourselves.
      }
    }
    setMode("off");
  }, []);

  const toggle = useCallback(async () => {
    if (modeRef.current === "off") await enter();
    else await exit();
  }, [enter, exit]);

  // Sync with the browser: native Esc / system exit must close the
  // overlay too, and a native enter we did not initiate still counts.
  useEffect(() => {
    const onChange = () => {
      if (document.fullscreenElement && document.fullscreenElement === ref.current) {
        setMode("native");
      } else if (!document.fullscreenElement && modeRef.current === "native") {
        setMode("off");
      }
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  // Escape closes the overlay fallback (native fullscreen handles its
  // own Escape and never delivers the key to the page).
  useEffect(() => {
    if (mode !== "overlay") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        void exit();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [mode, exit]);

  // Lock background scroll while fullscreen; restore the page scroll
  // position and the previously focused element on exit.
  const wasFullscreenRef = useRef(false);
  useEffect(() => {
    if (isFullscreen) {
      wasFullscreenRef.current = true;
      const previousOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      return () => {
        document.body.style.overflow = previousOverflow;
      };
    }
    if (wasFullscreenRef.current) {
      wasFullscreenRef.current = false;
      const restore = restoreRef.current;
      restoreRef.current = null;
      if (restore) {
        window.scrollTo(restore.scrollX, restore.scrollY);
        if (restore.focus instanceof HTMLElement && restore.focus.isConnected) {
          restore.focus.focus({ preventScroll: true });
        }
      }
    }
    return undefined;
  }, [isFullscreen]);

  // Leaving the page while native-fullscreen must not strand the browser.
  useEffect(
    () => () => {
      if (document.fullscreenElement && document.fullscreenElement === ref.current) {
        void document.exitFullscreen().catch(() => undefined);
      }
    },
    [],
  );

  return {
    ref,
    mode,
    isFullscreen,
    isNative: mode === "native",
    enter,
    exit,
    toggle,
    /** Apply to the same element `ref` points at, merged with its classes. */
    className: isFullscreen ? FULLSCREEN_CLASS : "",
  };
}

export function FullscreenToggleButton({
  isFullscreen,
  onToggle,
  enterLabel,
  exitLabel,
  className,
}: {
  isFullscreen: boolean;
  onToggle: () => void;
  enterLabel: string;
  exitLabel: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-label={isFullscreen ? exitLabel : enterLabel}
      aria-pressed={isFullscreen}
      className={className}
      onClick={onToggle}
    >
      {isFullscreen ? (
        <Minimize className="size-5" aria-hidden="true" />
      ) : (
        <Maximize className="size-5" aria-hidden="true" />
      )}
    </button>
  );
}
