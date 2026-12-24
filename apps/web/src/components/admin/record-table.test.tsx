import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BarChart, RecordCell, TableWrap } from "./shared";

describe("responsive admin records", () => {
  it("preserves one semantic row and action while exposing a visual mobile field label", () => {
    const onInspect = vi.fn();
    render(<TableWrap records><thead><tr><th scope="col">Name</th><th scope="col">Action</th></tr></thead>
      <tbody><tr><RecordCell label="Name">Reader</RecordCell><RecordCell label="Action"><button onClick={onInspect}>Inspect</button></RecordCell></tr></tbody></TableWrap>);
    const record = within(screen.getByRole("table"));
    expect(record.getAllByRole("columnheader")).toHaveLength(2);
    expect(record.getByRole("cell", { name: "Reader" })).toBeVisible();
    expect(record.getAllByRole("button", { name: "Inspect" })).toHaveLength(1);
    fireEvent.click(record.getByRole("button")); expect(onInspect).toHaveBeenCalledTimes(1);
  });

  it("renders a true zero for a zero-count chart observation", () => {
    const { container } = render(<BarChart data={[{ date: "2026-02-01", count: 0 }, { date: "2026-02-02", count: 3 }]} />);
    const bars = container.querySelectorAll("rect");
    expect(bars[0]).toHaveAttribute("height", "0");
    expect(Number(bars[1]?.getAttribute("height"))).toBeGreaterThan(0);
  });
});
