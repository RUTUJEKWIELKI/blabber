/**
 * Overlay positioning + layer scale — the single source of truth for
 * every floating surface (menus, popovers, tooltips, dialogs, sheets,
 * media viewer, fullscreen).
 *
 * Why this exists (root cause of the clipped share menu):
 * overlays used to render inline where they were declared, e.g. the
 * share dialog was a `fixed inset-0 z-50` child of the post card.
 * Feed cards carry `content-visibility: auto`, which implies layout,
 * style AND paint containment: a fixed descendant is then contained
 * by (and clipped to) the card box instead of the viewport, its
 * z-index only competes inside the card's stacking context (later
 * cards paint over it), and `max-h-[92dvh]` inside a ~200px card
 * produced a pointless inner scrollbar. Read cards additionally get
 * `opacity: 0.92`, another stacking context. No z-index value can fix
 * containment — the overlay must leave the card via a portal.
 *
 * Rules:
 * 1. Every overlay renders through a portal to `getOverlayContainer()`
 *    (the native fullscreen element when one is active — a body portal
 *    is invisible in native fullscreen — otherwise <body>).
 * 2. Anchored overlays are `position: fixed` and positioned with
 *    `computeOverlayPosition` (flip + shift + viewport padding), so
 *    overflow/stacking/transform ancestors cannot clip or bury them.
 * 3. z-index comes only from the scale below. Anchored/modal overlays
 *    add their stack depth, so a nested overlay always paints above
 *    its parent without inventing bigger numbers.
 */

export const LAYERS = {
  /** Sticky in-page bars (feed tabs, profile tabs, mobile header). */
  sticky: 20,
  /** App navigation (bottom bar / sidebar rail). */
  nav: 30,
  /** Persistent floating chrome: mini-chat, feedback, tour. */
  floating: 40,
  /**
   * Fullscreen fallback overlay. Deliberately below modal/popover so
   * menus opened from inside a fullscreen editor/thread stay visible.
   * (Native fullscreen is in the browser top layer regardless.)
   */
  fullscreen: 45,
  /** Call overlay: above fullscreen, below menus opened inside it. */
  call: 48,
  /**
   * Base for modal dialogs and anchored popovers/menus. Each open
   * overlay adds `depth * 2`, so nesting order == paint order.
   */
  overlay: 50,
  /** Base UI dropdown menus (opened from inside modals/fullscreen). */
  popover: 60,
  /** Tooltips paint above menus. */
  tooltip: 70,
  /** Toasts and update banners paint above everything else. */
  toast: 90,
} as const;

export type OverlayLayer = keyof typeof LAYERS;

/** Viewport padding kept around anchored overlays (px). */
export const OVERLAY_VIEWPORT_PADDING = 10;
/** Default gap between anchor and overlay (px). */
export const OVERLAY_OFFSET = 6;

export type OverlaySide = "top" | "bottom" | "left" | "right";
export type OverlayAlign = "start" | "center" | "end";

export type OverlayRect = {
  top: number;
  left: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
};

export type OverlayPositionInput = {
  /** Anchor rect in viewport coordinates (getBoundingClientRect). */
  anchor: OverlayRect;
  /** Natural (unclamped) overlay size. */
  size: { width: number; height: number };
  viewport: { width: number; height: number };
  side?: OverlaySide;
  align?: OverlayAlign;
  /** Gap between anchor and overlay. */
  offset?: number;
  /** Minimum distance from every viewport edge. */
  padding?: number;
};

export type OverlayPosition = {
  /** Fixed-position coordinates (viewport space). */
  top: number;
  left: number;
  /** Side actually used after flipping. */
  side: OverlaySide;
  align: OverlayAlign;
  /** Space available on the chosen side; cap height with this. */
  maxHeight: number;
  /** Viewport width minus padding on both sides. */
  maxWidth: number;
  /** True when the preferred side did not fit and we flipped. */
  flipped: boolean;
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

/**
 * Pure anchored positioning: flip to the opposite side when the
 * preferred side cannot fit the overlay (and the opposite side fits
 * better), then shift along the cross axis so the overlay stays
 * inside the viewport padding. When neither side fits the full
 * height, the roomier side wins and `maxHeight` caps the overlay so
 * it scrolls internally instead of leaving the viewport.
 */
export function computeOverlayPosition(input: OverlayPositionInput): OverlayPosition {
  const side = input.side ?? "bottom";
  const align = input.align ?? "start";
  const offset = input.offset ?? OVERLAY_OFFSET;
  const padding = input.padding ?? OVERLAY_VIEWPORT_PADDING;
  const { anchor, viewport } = input;
  const maxWidth = Math.max(0, viewport.width - padding * 2);
  const width = Math.min(input.size.width, maxWidth);
  const height = input.size.height;

  const vertical = side === "top" || side === "bottom";
  const space = {
    top: anchor.top - offset - padding,
    bottom: viewport.height - anchor.bottom - offset - padding,
    left: anchor.left - offset - padding,
    right: viewport.width - anchor.right - offset - padding,
  };
  const opposite: Record<OverlaySide, OverlaySide> = {
    top: "bottom",
    bottom: "top",
    left: "right",
    right: "left",
  };
  const needed = vertical ? height : width;
  let chosen = side;
  if (space[side] < needed && space[opposite[side]] > space[side]) {
    chosen = opposite[side];
  }
  const flipped = chosen !== side;
  const maxHeight = vertical
    ? Math.max(0, Math.min(space[chosen], viewport.height - padding * 2))
    : Math.max(0, viewport.height - padding * 2);
  const effectiveHeight = Math.min(height, maxHeight || height);

  let top: number;
  let left: number;
  if (vertical) {
    top = chosen === "bottom" ? anchor.bottom + offset : anchor.top - offset - effectiveHeight;
    left =
      align === "start"
        ? anchor.left
        : align === "end"
          ? anchor.right - width
          : anchor.left + anchor.width / 2 - width / 2;
    left = clamp(left, padding, viewport.width - padding - width);
    top = clamp(top, padding, viewport.height - padding - effectiveHeight);
  } else {
    left = chosen === "right" ? anchor.right + offset : anchor.left - offset - width;
    top =
      align === "start"
        ? anchor.top
        : align === "end"
          ? anchor.bottom - effectiveHeight
          : anchor.top + anchor.height / 2 - effectiveHeight / 2;
    top = clamp(top, padding, viewport.height - padding - effectiveHeight);
    left = clamp(left, padding, viewport.width - padding - width);
  }

  return { top, left, side: chosen, align, maxHeight, maxWidth, flipped };
}

/**
 * Portal target for overlays. In native fullscreen only descendants
 * of the fullscreen element are painted, so overlays must portal
 * there; otherwise <body> (outside every card/containment/stacking
 * context in the app tree).
 */
export function getOverlayContainer(): HTMLElement {
  const fullscreen = document.fullscreenElement;
  if (fullscreen instanceof HTMLElement) return fullscreen;
  return document.body;
}

/** z-index for an overlay at the given stack depth (0 = first open). */
export function overlayZIndex(depth: number): number {
  return LAYERS.overlay + Math.max(0, depth) * 2;
}
