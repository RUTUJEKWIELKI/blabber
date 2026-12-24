import { Aperture, Compass, Feather, Hexagon, Layers3, Orbit, Shapes } from "lucide-react";

import { getAvatarToken } from "@/lib/user";

const symbols = [Aperture, Compass, Feather, Hexagon, Layers3, Orbit] as const;

/** A small, stable wayfinding stamp; decorative, not a claim about a Space's topic. */
export function SpaceMark({ seed, large = false }: { seed?: string; large?: boolean }) {
  const tone = seed === undefined ? 0 : getAvatarToken(seed);
  const Symbol = symbols[tone - 1] ?? Shapes;
  return <span className={large ? "space-mark space-mark-lg" : "space-mark"} data-tone={tone} aria-hidden="true">
    <Symbol strokeWidth={1.65} />
  </span>;
}
