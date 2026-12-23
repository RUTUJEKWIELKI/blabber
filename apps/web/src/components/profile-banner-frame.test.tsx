import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { PROFILE_COVER_RATIOS } from "@/lib/profile-cover";
import { ProfileBanner } from "./profile-banner";

describe("identity artwork", () => {
  it("uses the same device crops as the upload editor without exposing a redundant image or action", () => {
    const { container } = render(<ProfileBanner compactFallback bannerUrl="/media/cover.webp" />);
    const frame = container.querySelector("figure")!;
    expect(frame.style.getPropertyValue("--profile-cover-phone")).toBe(String(PROFILE_COVER_RATIOS.phone));
    expect(frame.style.getPropertyValue("--profile-cover-wide")).toBe(String(PROFILE_COVER_RATIOS.desktop));
    expect(frame.dataset.coverKind).toBe("artwork");
    expect(frame).toHaveAttribute("aria-hidden", "true");
    expect(frame.querySelector("img")).toHaveAttribute("alt", "");
    expect(frame.querySelector("button, a, [tabindex]")).toBeNull();
  });

  it("restores compact preset dimensions for a missing photo and does not suppress a replacement", () => {
    const { container, rerender } = render(<ProfileBanner compactFallback bannerStyle="ink" bannerUrl="/missing.png" />);
    const frame = container.querySelector("figure")!;
    fireEvent.error(frame.querySelector("img")!);
    expect(frame.dataset.coverKind).toBe("preset");
    expect(frame).toHaveClass("bg-[#26221C]");
    rerender(<ProfileBanner compactFallback bannerUrl="/replacement.png" />);
    expect(frame.dataset.coverKind).toBe("artwork");
    expect(frame.querySelector("img")).toHaveAttribute("src", "/replacement.png");
  });
});
