export type PersonSummary = {
  id: string;
  name: string;
  username: string | null;
  image: string | null;
  bio: string | null;
  followerCount: number;
  postCount: number;
  isSelf: boolean;
  isFollowing: boolean;
};
