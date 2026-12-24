import { createGetUrl } from "fumadocs-core/source";

export const appName = "incommon Docs";
export const docsRoute = "/docs";
export const docsImageRoute = "/og/docs";

export const gitConfig = {
  user: "RUTUJEKWIELKI",
  repo: "blabber",
  branch: "master",
};

const getImageUrl = createGetUrl(docsImageRoute);

export function getPageImageUrl(page: { slugs: string[]; locale?: string }) {
  const segments = [...page.slugs, "image.png"];

  // Match the OG artwork revision without changing the route or static params.
  return { segments, url: getImageUrl(segments, page.locale) + "?v=2" };
}
