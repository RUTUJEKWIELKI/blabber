import type { AppRouter } from "@blabber/api/routers/index";
import { QueryCache, QueryClient } from "@tanstack/react-query";
import { createTRPCClient, httpBatchLink, splitLink } from "@trpc/client";
import { createTRPCOptionsProxy } from "@trpc/tanstack-react-query";
import { toast } from "sonner";

import { getServerOrigin } from "../lib/server-url";
import { localizeError, translate } from "../lib/i18n";
import { getLanguage } from "../lib/preferences";
import { maintenanceKey, readMaintenance } from "../lib/maintenance";
import { shouldRetryQuery } from "../lib/query-retry";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Consistent freshness window: navigating back within 60 s reuses
      // cached data instead of refetching every list (the shell and
      // most pages remount per route); mutations and realtime events
      // invalidate explicitly where freshness matters. Polling
      // queries set their own refetchInterval on top of this, and
      // interval refetches never run in a hidden tab.
      staleTime: 60_000,
      refetchIntervalInBackground: false,
      gcTime: 5 * 60_000,
      // Deterministic 4xx answers fail at once instead of being
      // retried 3x; only network/5xx failures retry (twice).
      retry: shouldRetryQuery,
    },
  },
  queryCache: new QueryCache({
    onError: (error, query) => {
      if (query.queryKey[0] === maintenanceKey[0]) return;
      if (queryClient.getQueryData(maintenanceKey) && window.location.pathname !== "/admin") return;
      // Localized like every other error surface (raw server messages
      // are English), and keyed by query so a failing polling query
      // replaces its toast instead of stacking one every interval.
      toast.error(localizeError(getLanguage(), error), {
        id: `query-error:${query.queryHash}`,
        action: {
          label: translate(getLanguage(), "common.tryAgain"),
          onClick: () => {
            query.invalidate();
          },
        },
      });
    },
  }),
});

function batch() {
  return httpBatchLink<AppRouter>({
    url: `${getServerOrigin()}/trpc`,
    async fetch(url, options) {
      const response = await fetch(url, { ...options, credentials: "include" });
      const notice = await readMaintenance(response);
      if (notice) queryClient.setQueryData(maintenanceKey, notice);
      return response;
    },
  });
}

export const trpcClient = createTRPCClient<AppRouter>({
  // The server rejects a whole batch if any procedure is unavailable.
  links: [splitLink({
    condition: op => /^(admin|monitoring)\./.test(op.path),
    true: batch(),
    false: batch(),
  })],
});

export const trpc = createTRPCOptionsProxy<AppRouter>({
  client: trpcClient,
  queryClient,
});
