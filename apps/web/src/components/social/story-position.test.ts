import { describe, expect, it } from "vitest";

import { constrainLayer, draggedPoint, nudgedPoint, pointOnCanvas } from "./story-position";

const canvas = { left: 120, top: 75, width: 400, height: 600 };
const sticker = { width: 48, height: 60 };

describe("direct story layer positioning", () => {
  it("uses the rendered canvas origin and dimensions instead of the viewport", () => {
    expect(pointOnCanvas({ x: 220, y: 525 }, canvas)).toEqual({ x: 25, y: 75 });
  });

  it("keeps an off-centre grab from jumping while following a drag", () => {
    const start = { x: 50, y: 45 };
    const contact = { x: 333, y: 354 };
    const relative = pointOnCanvas(contact, canvas)!;
    const offset = { x: relative.x - start.x, y: relative.y - start.y };
    expect(draggedPoint(contact, offset, canvas, sticker)).toEqual(start);
    expect(draggedPoint({ x: contact.x + 60, y: contact.y - 36 }, offset, canvas, sticker))
      .toEqual({ x: 65, y: 39 });
  });

  it("keeps the complete touch target inside the canvas when dragging past any edge", () => {
    expect(constrainLayer({ x: -40, y: 190 }, canvas, sticker)).toEqual({ x: 6, y: 95 });
    expect(constrainLayer({ x: 900, y: -70 }, canvas, sticker)).toEqual({ x: 94, y: 5 });
  });

  it("centres a widget larger than the canvas on the overflowing axis", () => {
    expect(constrainLayer({ x: 70, y: 80 }, canvas, { width: 2000, height: 100 })).toEqual({ x: 50, y: 80 });
  });

  it("uses the new measurements after the canvas changes size or scrolls", () => {
    const after = { left: 10, top: -50, width: 240, height: 320 };
    expect(draggedPoint({ x: 130, y: 190 }, { x: 0, y: 0 }, after, sticker)).toEqual({ x: 50, y: 75 });
  });

  it("supports precision and large keyboard steps with the same edge limits", () => {
    expect(nudgedPoint({ x: 50, y: 60 }, "ArrowRight", false, canvas, sticker)).toEqual({ x: 51, y: 60 });
    expect(nudgedPoint({ x: 50, y: 60 }, "ArrowDown", true, canvas, sticker)).toEqual({ x: 50, y: 70 });
    expect(nudgedPoint({ x: 90, y: 10 }, "ArrowUp", true, canvas, sticker)).toEqual({ x: 90, y: 5 });
    expect(nudgedPoint({ x: 90, y: 10 }, "ArrowLeft", true, canvas, sticker)).toEqual({ x: 80, y: 10 });
  });

  it("ignores hidden canvases and unrelated keys without emitting invalid positions", () => {
    const zero = { ...canvas, width: 0 };
    expect(draggedPoint({ x: 20, y: 10 }, { x: 0, y: 0 }, zero, sticker)).toBeUndefined();
    expect(nudgedPoint({ x: 20, y: 10 }, "ArrowUp", false, zero, sticker)).toBeUndefined();
    expect(nudgedPoint({ x: 20, y: 10 }, "Tab", false, canvas, sticker)).toBeUndefined();
  });
});
