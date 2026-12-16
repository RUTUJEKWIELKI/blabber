export type PersonSummary = {
  id: string;
  name: string;
  username: string | null;
  image: string | null;
  bio: string | null;
  followerCount: number | null;
  postCount: number | null;
  isSelf: boolean;
  isFollowing: boolean;
};
