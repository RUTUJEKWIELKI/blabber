/** Positions sent to the API are the centre of a layer, as a percentage of the canvas. */
export type LayerPoint = { x: number; y: number };
export type Box = { left: number; top: number; width: number; height: number };
export type LayerSize = Pick<Box, "width" | "height">;

export function pointOnCanvas(point: LayerPoint, box: Box): LayerPoint | undefined {
  if (box.width <= 0 || box.height <= 0) return undefined;
  return { x: (point.x - box.left) * 100 / box.width, y: (point.y - box.top) * 100 / box.height };
}

function boundedAxis(value: number, extent: number, canvasExtent: number) {
  // Half a layer is the closest its centre can get to a wall; centre oversized widgets.
  const inset = Math.min(50, Math.max(0, extent * 50 / canvasExtent));
  return Math.round(Math.max(inset, Math.min(100 - inset, value)) * 100) / 100;
}

export function constrainLayer(point: LayerPoint, box: Box, size: LayerSize): LayerPoint {
  return { x: boundedAxis(point.x, size.width, box.width), y: boundedAxis(point.y, size.height, box.height) };
}

export function draggedPoint(point: LayerPoint, grabOffset: LayerPoint, box: Box, size: LayerSize) {
  const relative = pointOnCanvas(point, box);
  if (!relative) return undefined;
  return constrainLayer({ x: relative.x - grabOffset.x, y: relative.y - grabOffset.y }, box, size);
}

export function nudgedPoint(origin: LayerPoint, key: string, coarse: boolean, box: Box, size: LayerSize) {
  if (box.width <= 0 || box.height <= 0) return undefined;
  const step = coarse ? 10 : 1;
  const dx = key === "ArrowLeft" ? -step : key === "ArrowRight" ? step : 0;
  const dy = key === "ArrowUp" ? -step : key === "ArrowDown" ? step : 0;
  if (!dx && !dy) return undefined;
  return constrainLayer({ x: origin.x + dx, y: origin.y + dy }, box, size);
}
