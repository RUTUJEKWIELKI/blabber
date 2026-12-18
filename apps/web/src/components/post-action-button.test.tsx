import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { PostActionButton } from "./post-action-button";

function Action({ action = "like", cached }: { action?: "like" | "bookmark"; cached?: boolean }) {
  const [pressed, setPressed] = useState(false);
  return (
    <PostActionButton
      action={action}
      aria-label={action}
      aria-pressed={cached ?? pressed}
      onClick={() => setPressed(!pressed)}
    />
  );
}

// jsdom has no CSS animation engine. Model the SVG's actual keyframes
// separately from its fill transition, which can run without a spring.
function mockEffects() {
  const button = screen.getByRole("button");
  const marker = button.querySelector("[data-action]")!;
  const effects = vi.fn<() => object[]>(() => [{ transitionProperty: "fill-opacity" }]);
  Object.defineProperty(marker.querySelector("svg")!, "getAnimations", { value: effects });
  return { button, marker, effects };
}

describe("post reaction motion", () => {
  it.each(["like", "bookmark"] as const)("never arms a reduced-motion %s for later playback", action => {
    render(<Action action={action} />);
    const { button, marker } = mockEffects();
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(marker).not.toHaveAttribute("data-animate");
  });

  it("cleans up a cancelled effect without clearing a newer reaction", async () => {
    render(<Action />);
    const { button, marker, effects } = mockEffects();
    const first = Promise.withResolvers<void>();
    const second = Promise.withResolvers<void>();
    effects.mockReturnValueOnce([{ animationName: "heart-spring", finished: first.promise }])
      .mockReturnValueOnce([{ animationName: "heart-spring", finished: second.promise }]);
    fireEvent.click(button);
    expect(marker).toHaveAttribute("data-animate");
    fireEvent.click(button);
    expect(marker).not.toHaveAttribute("data-animate");
    fireEvent.click(button);
    await act(async () => first.reject(new DOMException("Cancelled", "AbortError")));
    expect(marker).toHaveAttribute("data-animate");
    await act(async () => second.reject(new DOMException("Cancelled", "AbortError")));
    expect(marker).not.toHaveAttribute("data-animate");
    expect(button).toHaveAttribute("aria-pressed", "true");
  });

  it("does not replay a failed optimistic action when the cache later updates", () => {
    const { rerender } = render(<Action />);
    const { button, marker, effects } = mockEffects();
    effects.mockReturnValue([{ animationName: "heart-spring", finished: new Promise(() => {}) }]);
    fireEvent.click(button);
    expect(marker).toHaveAttribute("data-animate");
    rerender(<Action cached={false} />);
    rerender(<Action cached />);
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(marker).not.toHaveAttribute("data-animate");
  });
});
