import { useMutation, useQuery } from "@tanstack/react-query";
import { Select } from "@blabber/ui/components/select";
import { useState } from "react";
import { toast } from "sonner";

import { formatDateTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

import {
  ConfirmButton,
  EmptyLine,
  ErrorLine,
  LoadingLine,
  Pager,
  RecordCell,
  TableWrap,
  errorSourceLabel,
  inputCls,
  labelCls,
  tdCls,
  thCls,
  useAdminInvalidate,
} from "./shared";

const LIMIT = 30;

export function ErrorsTab() {
  const { t, tError, language } = useI18n();
  const invalidate = useAdminInvalidate();
  const [source, setSource] = useState<"all" | "trpc" | "http" | "server">("all");
  const [offset, setOffset] = useState(0);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const list = useQuery(trpc.admin.listErrors.queryOptions({ limit: LIMIT, offset, source }));
  const clear = useMutation(
    trpc.admin.clearErrors.mutationOptions({
      onSuccess: async (result) => {
        toast.success(t("admin.errorsCleared", { count: result.deleted }));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className={labelCls}>
          {t("admin.colSource")}
          <Select
            value={source}
            onChange={(e) => {
              setSource(e.target.value as typeof source);
              setOffset(0);
            }}
            className={inputCls}
          >
            <option value="all">{t("admin.filterAll")}</option>
            {["trpc", "http", "server"].map((id) => (
              <option key={id} value={id}>{errorSourceLabel(id, t)}</option>
            ))}
          </Select>
        </label>
        <ConfirmButton
          label={t("admin.errorsClear")}
          variant="destructive"
          disabled={clear.isPending}
          onConfirm={() => clear.mutate({ olderThanDays: 30 })}
        />
      </div>
      {list.isPending ? (
        <LoadingLine />
      ) : list.isError || !list.data ? (
        <ErrorLine />
      ) : list.data.items.length === 0 ? (
        <EmptyLine />
      ) : (
        <>
          <TableWrap records>
            <thead role="rowgroup">
              <tr role="row" className="border-b border-border">
                <th scope="col" className={thCls}>{t("admin.colCreated")}</th>
                <th scope="col" className={thCls}>{t("admin.colSource")}</th>
                <th scope="col" className={thCls}>{t("admin.colPath")}</th>
                <th scope="col" className={thCls}>{t("admin.colContent")}</th>
                <th scope="col" className={thCls}>{t("admin.colActions")}</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {list.data.items.map((item: any) => (
                <tr role="row" key={item.id} className="border-b border-border last:border-0">
                  <RecordCell label={t("admin.colCreated")} className={`${tdCls} tabular-nums`}>{formatDateTime(item.createdAt, language)}</RecordCell>
                  <RecordCell label={t("admin.colSource")} className={tdCls}>{errorSourceLabel(item.source, t)}</RecordCell>
                  <RecordCell label={t("admin.colPath")} className={`${tdCls} font-mono text-xs`}>{item.path ?? "—"}</RecordCell>
                  <RecordCell label={t("admin.colContent")} className={`${tdCls} max-w-md`}>
                    <span className="line-clamp-2">{item.message}</span>
                    {expandedId === item.id && item.stack && (
                      <pre className="mt-2 max-h-64 overflow-auto rounded-xl bg-muted p-3 font-mono text-xs whitespace-pre-wrap">
                        {item.stack}
                      </pre>
                    )}
                  </RecordCell>
                  <RecordCell label={t("admin.colActions")} className={tdCls}>
                    {item.stack && (
                      <ConfirmButton
                        label={t("admin.actionDetails")}
                        onConfirm={() => setExpandedId(expandedId === item.id ? null : item.id)}
                      />
                    )}
                  </RecordCell>
                </tr>
              ))}
            </tbody>
          </TableWrap>
          <Pager offset={offset} limit={LIMIT} total={list.data.total} onPage={setOffset} />
        </>
      )}
    </div>
  );
}

export function AuditTab() {
  const { t, language } = useI18n();
  const [action, setAction] = useState("");
  const [offset, setOffset] = useState(0);
  const list = useQuery(
    trpc.admin.listAudit.queryOptions({
      limit: LIMIT, offset, action: action.trim() || undefined,
    }),
  );

  return (
    <div className="space-y-4">
      <label className={`${labelCls} max-w-md`}>
        {t("admin.colAction")}
        <input
          value={action}
          onChange={(e) => {
            setAction(e.target.value);
            setOffset(0);
          }}
          placeholder={t("admin.auditFilter")}
          className={inputCls}
        />
      </label>
      {list.isPending ? (
        <LoadingLine />
      ) : list.isError || !list.data ? (
        <ErrorLine />
      ) : list.data.items.length === 0 ? (
        <EmptyLine />
      ) : (
        <>
          <TableWrap records>
            <thead role="rowgroup">
              <tr role="row" className="border-b border-border">
                <th scope="col" className={thCls}>{t("admin.colCreated")}</th>
                <th scope="col" className={thCls}>{t("admin.colActor")}</th>
                <th scope="col" className={thCls}>{t("admin.colAction")}</th>
                <th scope="col" className={thCls}>{t("admin.colTarget")}</th>
                <th scope="col" className={thCls}>{t("admin.detailsJson")}</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {list.data.items.map((item: any) => (
                <tr role="row" key={item.id} className="border-b border-border last:border-0">
                  <RecordCell label={t("admin.colCreated")} className={`${tdCls} tabular-nums`}>{formatDateTime(item.createdAt, language)}</RecordCell>
                  <RecordCell label={t("admin.colActor")} className={tdCls}>
                    {item.actor.name}
                    <span className="block text-xs text-muted-foreground">{item.actor.email}</span>
                  </RecordCell>
                  <RecordCell label={t("admin.colAction")} className={`${tdCls} font-mono text-xs`}>{item.action}</RecordCell>
                  <RecordCell label={t("admin.colTarget")} className={`${tdCls} font-mono text-xs`}>
                    {item.targetType}
                    {item.targetId ? `: ${item.targetId}` : ""}
                  </RecordCell>
                  <RecordCell label={t("admin.detailsJson")} className={`${tdCls} max-w-sm font-mono text-xs break-all`}>
                    {item.details ? JSON.stringify(item.details) : "—"}
                  </RecordCell>
                </tr>
              ))}
            </tbody>
          </TableWrap>
          <Pager offset={offset} limit={LIMIT} total={list.data.total} onPage={setOffset} />
        </>
      )}
    </div>
  );
}
