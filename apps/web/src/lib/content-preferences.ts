import { useQuery } from "@tanstack/react-query";
import { trpcClient } from "@/utils/trpc";

// Include the account in this presentation cache. Switching accounts must not
// inherit a previous reader's permission to open a covered post.
export const contentPreferencesKey = (viewerId: string) => ["viewer-content-preferences", viewerId] as const;
export function useContentPreferences(viewerId: string) {
  return useQuery({
    queryKey: contentPreferencesKey(viewerId),
    queryFn: ({ signal }) => trpcClient.account.contentPreferences.query(undefined, { signal }),
    enabled: Boolean(viewerId),
    staleTime: 30_000,
  });
}
