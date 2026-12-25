import { writeFile } from "node:fs/promises";
import { renderGenericInviteCardPng, type GenericInviteKind } from "../src/invite-card-png";

// Run from apps/server with the pinned Sharp dependency installed:
// node --import tsx scripts/render-invite-art.ts
const kinds: GenericInviteKind[] = ["chat", "beta", "community"];
for (const kind of kinds) {
  const image = await renderGenericInviteCardPng(kind);
  if (image.length >= 200_000) throw new Error("Invite raster exceeds the static asset budget");
  await writeFile(new URL(`../../web/public/invite-art/${kind}-v2.png`, import.meta.url), image);
}
