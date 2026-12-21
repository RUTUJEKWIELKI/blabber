export const SIDE = 3;
export const TILE_COUNT = SIDE * SIDE;

const indices = Array.from({ length: TILE_COUNT }, (_, index) => index);
const masks = indices.map((selected) => indices.reduce((mask, index) => {
  const distance = Math.abs(Math.floor(index / SIDE) - Math.floor(selected / SIDE)) +
    Math.abs(index % SIDE - selected % SIDE);
  return distance <= 1 ? mask | (1 << index) : mask;
}, 0));

export const LIGHT_GRID_START = { lights: masks[0]! ^ masks[4]! ^ masks[8]!, moves: 0 };

export function selectLight(round: typeof LIGHT_GRID_START, index: number) {
  if (round.lights === 0 || !Number.isInteger(index) || index < 0 || index >= TILE_COUNT) return round;
  return { lights: round.lights ^ masks[index]!, moves: round.moves + 1 };
}
