/** Review the linked official source whenever an observation changes. Keep this a field guide, not a feature score. */
export const COMPARISON_REVIEWED_ON = "2026-12-23";
const incommon = "https://github.com/RUTUJEKWIELKI/blabber/blob/672785c57b51eb3eb467dddf948a0d798cce68ec";

export const PLATFORMS = {
  incommon: {
    name: "incommon",
    feed: incommon + "/packages/api/src/routers/post.ts#L299-L389",
    people: incommon + "/apps/web/src/routes/_auth/spaces.tsx#L86-L189",
    messages: "https://github.com/RUTUJEKWIELKI/blabber/blob/6f88d89ee143b1cbad319aa694d93da2aa18b078/docs/native-mls-production-groups-media.md",
    formats: incommon + "/packages/api/src/routers/post.ts#L546-L579",
    controls: incommon + "/packages/api/src/routers/user.ts#L602-L632",
  },
  x: {
    name: "X",
    feed: "https://help.x.com/en/resources/recommender-systems/for-you-home-timeline-recommendations",
    people: "https://help.x.com/en/using-x/x-lists",
    messages: "https://help.x.com/en/using-x/direct-messages",
    formats: "https://help.x.com/en/using-x/types-of-posts",
    controls: "https://help.x.com/en/safety-and-security/public-and-protected-posts",
  },
  facebook: {
    name: "Facebook",
    feed: "https://about.fb.com/news/2022/07/home-and-feeds-on-facebook/",
    people: "https://about.fb.com/news/2019/08/groups-privacy-settings/",
    messages: "https://about.fb.com/news/2024/10/facebook-local-tab-messenger-communities-ai/",
    formats: "https://about.fb.com/news/2022/07/home-and-feeds-on-facebook/",
    controls: "https://about.fb.com/news/2014/05/making-it-easier-to-share-with-who-you-want/",
  },
  bluesky: {
    name: "Bluesky",
    feed: "https://bsky.social/about/blog/09-04-2024-welcome",
    people: "https://bsky.social/about/blog/06-26-2024-starter-packs",
    messages: "https://bsky.social/about/blog/05-22-2024-direct-messages",
    formats: "https://bsky.social/about/blog/09-11-2024-video",
    controls: "https://bsky.social/about/faq",
  },
} as const;

export const ALTERNATIVES = ["x", "facebook", "bluesky"] as const;
export type PlatformId = keyof typeof PLATFORMS;
export type Alternative = (typeof ALTERNATIVES)[number];
export const TOPICS = ["feed", "people", "messages", "formats", "controls"] as const;
