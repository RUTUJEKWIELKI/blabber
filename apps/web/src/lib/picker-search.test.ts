import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { usePickerSearch } from "./picker-search";

describe("picker search", () => {
  afterEach(() => vi.useRealTimers());
  it("does not allow stale results during rapid changes and waits for two letters", () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ value }) => usePickerSearch(value), { initialProps: { value: "" } });
    rerender({ value: "Al" });
    expect(result.current).toEqual({ query: "", waiting: true, enabled: false });
    act(() => vi.advanceTimersByTime(180));
    expect(result.current).toEqual({ query: "Al", waiting: false, enabled: true });
    rerender({ value: "Alex" });
    expect(result.current.enabled).toBe(false);
    rerender({ value: "A" });
    act(() => vi.advanceTimersByTime(180));
    expect(result.current.enabled).toBe(false);
  });
});
