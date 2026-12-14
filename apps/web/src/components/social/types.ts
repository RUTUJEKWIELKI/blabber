// Shared social-layer DTOs (Etap 3), mirroring packages/api/src/lib/social.ts
// and routers/social.ts responses.

export type PostSocialMeta = {
  postId: string;
  authorId: string;
  visibility: string;
  friendsListId: string | null;
  kind: string;
  threadId: string | null;
  threadPosition: number | null;
  threadTotal: number | null;
  title: string | null;
  gallery: string[] | null;
  spoiler: boolean;
  contentWarning: string | null;
  replyPolicy: string;
  quotePolicy: string;
  discussionClosed: boolean;
  bestReplyId: string | null;
};

export type StoryElement =
  | { id: string; type: "text"; text: string; x: number; y: number; size: number }
  | { id: string; type: "sticker"; emoji: string; x: number; y: number; size: number }
  | { id: string; type: "drawing"; color: string; width: number; points: Array<[number, number]> }
  | { id: string; type: "poll"; question: string; options: string[]; x: number; y: number }
  | { id: string; type: "quiz"; question: string; options: string[]; correctIndex: number; x: number; y: number }
  | { id: string; type: "question"; prompt: string; x: number; y: number }
  | { id: string; type: "countdown"; label: string; endsAt: string; x: number; y: number };

export type SocialStory = {
  id: string;
  userId: string;
  mediaUrl: string | null;
  text: string | null;
  background: string | null;
  createdAt: string;
  expiresAt: string;
  seen: boolean;
  mine: boolean;
  audience: string;
  customAudience: string[];
  archived: boolean;
  highlightId: string | null;
  mediaType: string;
  elements: StoryElement[];
  coAuthors: Array<{ userId: string; status: string }>;
  myCoAuthorStatus: string | null;
};

export type Person = { id: string; name: string; username: string | null; image: string | null };

/** Solid story backgrounds (no gradients). Keys match STORY_BACKGROUNDS. */
export const STORY_BACKGROUND_CLASSES: Record<string, string> = {
  green: "bg-primary text-primary-foreground",
  clay: "bg-[#9A3B1E] text-white",
  ink: "bg-foreground text-background",
  paper: "bg-accent text-foreground",
  ochre: "bg-[#8A5F0B] text-white",
  slate: "bg-[#31506B] text-white",
};

export const STORY_DRAW_COLORS = ["#ffffff", "#1c2420", "#2e6b4f", "#9a3b1e", "#c98a1b", "#31506b"] as const;
