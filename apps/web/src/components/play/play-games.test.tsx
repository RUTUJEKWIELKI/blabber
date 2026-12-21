import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { dailyEcho, ECHO_SYMBOLS, mergeMove, mergeStart, utcGameDay } from "@/lib/play-games";

import { MergeBlocks } from "./merge-blocks";
import { PatternEcho } from "./pattern-echo";

vi.mock("@/lib/i18n", () => ({ useI18n: () => ({ language: "en" }) }));

describe("standalone Play games", () => {
  it("lets a keyboard player study and repeat an Echo round; replay is the same daily pattern", async () => {
    const user = userEvent.setup();
    render(<PatternEcho />);
    const sequence = dailyEcho(utcGameDay()).slice(0, 3);
    const ready = screen.getByRole("button", { name: "Ready to repeat" });
    const original = screen.getAllByRole("listitem").map(item => item.textContent);
    expect(original).toHaveLength(3);
    await user.click(ready);
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(screen.getByRole("button", { name: "1 · Circle" })).toHaveFocus();
    await user.keyboard(sequence.map(shape => ECHO_SYMBOLS.indexOf(shape) + 1).join(""));
    expect(screen.getByText("Round 2 of 7")).toBeVisible();
    expect(screen.getByRole("button", { name: "Ready to repeat" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Start over" }));
    expect(screen.getAllByRole("listitem").map(item => item.textContent)).toEqual(original);
  });

  it("accepts focused arrow keys and direction clicks on the same board", async () => {
    const user = userEvent.setup();
    render(<MergeBlocks />);
    const board = screen.getByRole("table", { name: "Merge Blocks board" });
    const now = mergeStart(utcGameDay());
    const initialCells = within(board).getAllByRole("cell").map(cell => cell.textContent);
    board.focus();
    const direction = mergeMove(now, "left") === now ? "right" : "left";
    await user.keyboard(direction === "left" ? "{ArrowLeft}" : "{ArrowRight}");
    const moved = mergeMove(now, direction);
    expect(within(board).getAllByRole("cell").map(cell => cell.textContent))
      .toEqual(moved.tiles.map(value => value ? value.toLocaleString("en") : "Empty"));
    await user.click(screen.getByRole("button", { name: "Slide down" }));
    expect(within(board).getAllByRole("cell").map(cell => cell.textContent))
      .toEqual(mergeMove(moved, "down").tiles.map(value => value ? value.toLocaleString("en") : "Empty"));
    await user.click(screen.getByRole("button", { name: "Start over" }));
    expect(within(board).getAllByRole("cell").map(cell => cell.textContent)).toEqual(initialCells);
  });
});
