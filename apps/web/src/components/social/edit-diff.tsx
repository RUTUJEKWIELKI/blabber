import { useQuery } from "@tanstack/react-query";

import { SimpleDialog } from "@/components/post-extras";
import { formatDateTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

/** Word-level diff of each edit (social.editHistoryDiff). */
export function EditDiffDialog({
  postId,
  open,
  onClose,
}: {
  postId: string;
  open: boolean;
  onClose: () => void;
}) {
  const { t, language } = useI18n();
  const query = useQuery({ ...trpc.social.editHistoryDiff.queryOptions({ postId }), enabled: open });
  return (
    <SimpleDialog open={open} title={t("social.editDiffTitle")} onClose={onClose}>
      {query.isPending ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t("common.loading")}
        </p>
      ) : !query.data?.items.length ? (
        <p className="text-sm text-muted-foreground">{t("extras.noPreviousVersions")}</p>
      ) : (
        <ol className="space-y-4">
          {query.data.items.map((item: any) => (
            <li key={item.id} className="border-l-2 border-border pl-3">
              <p className="text-xs text-muted-foreground">{formatDateTime(item.createdAt, language)}</p>
              <p className="mt-1 text-sm leading-7 break-words">
                {item.diff.map((token: any, index: number) =>
                  token.type === "same" ? (
                    <span key={index}>{token.text} </span>
                  ) : token.type === "add" ? (
                    <ins key={index} className="rounded bg-primary/15 px-0.5 font-medium text-foreground no-underline">
                      {token.text}{" "}
                    </ins>
                  ) : (
                    <del key={index} className="rounded bg-destructive/10 px-0.5 text-muted-foreground">
                      {token.text}{" "}
                    </del>
                  ),
                )}
              </p>
            </li>
          ))}
        </ol>
      )}
      <p className="mt-4 text-xs text-muted-foreground">{t("social.editDiffLegend")}</p>
    </SimpleDialog>
  );
}
