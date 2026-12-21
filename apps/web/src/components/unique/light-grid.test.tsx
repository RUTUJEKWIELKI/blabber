import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { lightGridCopy, puzzleCopy } from "@/lib/i18n/light-grid";
import { LIGHT_GRID_START, selectLight } from "@/lib/light-grid";
import { SUPPORTED_LANGUAGES } from "@/lib/preferences";
import { LightGrid } from "./light-grid";

const named = (name: string) => screen.getByRole("button", { name });
afterEach(() => vi.restoreAllMocks());

async function open() {
  const user = userEvent.setup();
  render(<LightGrid />);
  expect(screen.queryByRole("button", { name: "Light 1" })).toBeNull();
  named("Play").focus();
  await user.keyboard("{Enter}{Tab}");
  expect(named("Light 1")).toHaveFocus();
  return user;
}

async function solve(user: ReturnType<typeof userEvent.setup>) {
  await user.keyboard("{Enter}");
  await user.click(named("Light 5"));
  await user.click(named("Light 9"));
}

describe("first-party Light Grid", () => {
  it("flips the selected tile and orthogonal neighbors, without crossing edges", () => {
    const next = selectLight(LIGHT_GRID_START, 2);
    expect(next.lights ^ LIGHT_GRID_START.lights).toBe((1 << 2) | (1 << 1) | (1 << 5));
    expect(next.moves).toBe(1);
    expect(selectLight(LIGHT_GRID_START, Number.NaN)).toBe(LIGHT_GRID_START);
    expect(selectLight(LIGHT_GRID_START, 9)).toBe(LIGHT_GRID_START);
    const won = [0, 4, 8].reduce(selectLight, LIGHT_GRID_START);
    expect(won).toEqual({ lights: 0, moves: 3 });
    expect(selectLight(won, 4)).toBe(won);
  });

  it("opens from the keyboard, explains rules, restores focus and allows restart", async () => {
    const user = await open();
    expect(named("Light 1")).toHaveAttribute("aria-pressed", "true");
    await user.keyboard(" ");
    expect(named("Light 1")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("status")).toHaveTextContent("Moves: 1");
    named("How to play").focus();
    await user.keyboard("{Enter}");
    const rules = screen.getByRole("dialog", { name: "How to play" });
    expect(within(rules).getByRole("button", { name: "Close" })).toHaveFocus();
    expect(rules).toHaveTextContent("Switch off all nine lights.");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(named("How to play")).toHaveFocus();
    await user.click(named("Start over"));
    expect(screen.getByRole("status")).toHaveTextContent("Moves: 0");
    expect(named("Light 1")).toHaveAttribute("aria-pressed", "true");
  });

  it("keeps moves local and copies only a confirmed result without publishing", async () => {
    const request = vi.spyOn(globalThis, "fetch");
    const user = await open();
    const clipboard = vi.spyOn(navigator.clipboard, "writeText");
    const write = vi.spyOn(Storage.prototype, "setItem");
    await solve(user);
    expect(screen.getByRole("status")).toHaveTextContent("Puzzle solved · Moves: 3");
    expect(named("Light 1")).toHaveAttribute("aria-disabled", "true");
    expect(clipboard).not.toHaveBeenCalled();
    await user.click(named("Puzzle solved"));
    const result = screen.getByRole("dialog", { name: "Puzzle solved" });
    expect(within(result).getByRole("textbox")).toHaveValue("I solved Light Grid on incommon. Moves: 3.");
    expect(clipboard).not.toHaveBeenCalled();
    await user.click(within(result).getByRole("button", { name: "Copy result for a post" }));
    expect(clipboard).toHaveBeenCalledExactlyOnceWith("I solved Light Grid on incommon. Moves: 3.");
    expect(within(result).getByRole("status")).toHaveTextContent("Copied");
    expect(request).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it("keeps the result selectable if clipboard permission is denied", async () => {
    const user = await open();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error());
    await solve(user);
    await user.click(named("Puzzle solved"));
    const result = screen.getByRole("dialog", { name: "Puzzle solved" });
    await user.click(within(result).getByRole("button", { name: "Copy result for a post" }));
    expect(within(result).getByRole("textbox")).toHaveFocus();
    expect(within(result).getByRole("status")).toHaveTextContent("copy it manually");
  });

  it("supplies every label and interpolated move count in all shipped languages", () => {
    expect(Object.keys(lightGridCopy).sort()).toEqual([...SUPPORTED_LANGUAGES].sort());
    for (const language of SUPPORTED_LANGUAGES) {
      expect(lightGridCopy[language]).toHaveLength(13);
      expect(lightGridCopy[language].every((label) => label.trim())).toBe(true);
      expect(puzzleCopy(language).shareText(3)).toContain(new Intl.NumberFormat(language).format(3));
      expect(puzzleCopy(language).moves(0)).not.toContain("{n}");
    }
  });
});
