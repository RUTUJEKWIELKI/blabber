import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useI18n } from "@/lib/i18n";
import { verificationLabels } from "@/lib/i18n/verification";
import { trpc } from "@/utils/trpc";

export function VerificationRequest({ userId }: { userId: string }) {
  const { t, tError, language } = useI18n();
  const copy = verificationLabels(language);
  const client = useQueryClient();
  const query = trpc.beta.verificationRequestStatus.queryOptions({ userId });
  const state = useQuery(query);
  const request = useMutation(trpc.beta.requestVerification.mutationOptions({
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: query.queryKey }),
        client.invalidateQueries({ queryKey: trpc.user.profile.queryKey() }),
      ]);
    },
  }));
  return (
    <section className="space-y-2 border-t border-border px-4 py-3 @md:px-6" aria-label={copy.request}>
      <p className="max-w-prose text-muted-foreground">{copy.explanation}</p>
      {state.isError ? <Button variant="outline" type="button" onClick={() => void state.refetch()}>{t("common.tryAgain")}</Button>
        : state.isPending ? <span role="status">{t("common.loading")}</span>
        : state.data.status === "none" ? (
          <Button type="button" variant="outline" size="sm" disabled={request.isPending} onClick={() => request.mutate()}>
            {copy.request}
          </Button>
        ) : <p role="status">{state.data.status === "closed" ? copy.closed : copy.pending}</p>}
      {request.isError && <p role="alert" className="text-destructive">{tError(request.error)}</p>}
    </section>
  );
}
