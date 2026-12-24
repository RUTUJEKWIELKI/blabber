import { Button } from "@blabber/ui/components/button";
import { Select } from "@blabber/ui/components/select";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { UserAvatar } from "@/components/user-avatar";
import { verificationLabels } from "@/lib/i18n/verification";
import { formatDate } from "@/lib/format";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

import {
  ConfirmButton,
  EmptyLine,
  ErrorLine,
  LoadingLine,
  Pager,
  SectionTitle,
  RecordCell,
  TableWrap,
  hasPermission,
  inputCls,
  labelCls,
  panelCls,
  tdCls,
  thCls,
  useAdminMutationOptions,
  type AdminPermissions,
} from "./shared";

const LIMIT = 30;
type RoleFilter = "all" | "user" | "moderator" | "admin";

export function roleLabelKey(role: string): MessageKey {
  if (role === "admin") return "admin.roleAdmin";
  if (role === "moderator") return "admin.roleModerator";
  return "admin.roleUser";
}

export function UsersTab({ permissions }: { permissions: AdminPermissions }) {
  const { t, formatNumber, language } = useI18n();
  const options = useAdminMutationOptions();
  const [query, setQuery] = useState("");
  const [role, setRole] = useState<RoleFilter>("all");
  const [suspendedOnly, setSuspendedOnly] = useState(false);
  const [offset, setOffset] = useState(0);
  const [queueOpen, setQueueOpen] = useState(false);
  const [queueOffset, setQueueOffset] = useState(0);
  const canVerify = hasPermission(permissions, "users.verify");
  const queue = useQuery({ ...trpc.admin.verificationRequests.queryOptions({ limit: LIMIT, offset: queueOffset }), enabled: canVerify && queueOpen });
  const closeRequest = useMutation(trpc.admin.closeVerificationRequest.mutationOptions(options));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [days, setDays] = useState(7);

  const list = useQuery(
    trpc.admin.listUsers.queryOptions({
      limit: LIMIT,
      offset,
      query: query.trim() || undefined,
      role: role === "all" ? undefined : role,
      suspendedOnly,
    }),
  );
  const detail = useQuery({
    ...trpc.admin.userDetail.queryOptions({ userId: selectedId ?? "" }),
    enabled: Boolean(selectedId),
  });

  const changeRole = useMutation(trpc.admin.setRole.mutationOptions(options));
  const suspend = useMutation(trpc.admin.suspendUser.mutationOptions(options));
  const unsuspend = useMutation(trpc.admin.unsuspendUser.mutationOptions(options));
  const warn = useMutation(trpc.admin.warnUser.mutationOptions(options));
  const setVerified = useMutation(trpc.admin.setVerified.mutationOptions(options));
  const busy = changeRole.isPending || suspend.isPending || unsuspend.isPending || warn.isPending || setVerified.isPending;

  return (
    <div className="space-y-4">
      {canVerify && (
        <details className={panelCls} onToggle={(event) => setQueueOpen(event.currentTarget.open)}>
          <summary className="cursor-pointer rounded-md font-semibold focus-visible:outline-2">{verificationLabels(language).queue}</summary>
          {queueOpen && (queue.isPending ? <LoadingLine /> : queue.isError || !queue.data ? <ErrorLine /> : <>
            <ul className="mt-2 divide-y divide-border">
              {queue.data.items.map(row => (
                <li key={row.id} className="flex flex-wrap items-center gap-2 py-2">
                  <span className="min-w-0 flex-1 break-words">{row.account.name} {row.account.username && <bdi>@{row.account.username}</bdi>}</span>
                  <Button size="sm" type="button" variant="outline" onClick={() => setSelectedId(row.account.id)}>{t("admin.actionDetails")}</Button>
                  <ConfirmButton label={t("beta7.adminMarkClosed")} disabled={closeRequest.isPending}
                    onConfirm={() => closeRequest.mutate({ id: row.id })} />
                </li>
              ))}
            </ul>
            {!queue.data.items.length && <EmptyLine />}
            {(queueOffset > 0 && queueOffset >= queue.data.total)
              ? <Button type="button" variant="ghost" onClick={() => setQueueOffset(0)}>{t("admin.prevPage")}</Button>
              : <Pager offset={queueOffset} limit={LIMIT} total={queue.data.total} onPage={setQueueOffset} />}
          </>)}
        </details>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <label className={`${labelCls} min-w-56 flex-1`}>
          {t("admin.tabUsers")}
          <input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setOffset(0);
            }}
            placeholder={t("admin.searchUsers")}
            className={inputCls}
          />
        </label>
        <label className={labelCls}>
          {t("admin.colRole")}
          <Select
            value={role}
            onChange={(e) => {
              setRole(e.target.value as RoleFilter);
              setOffset(0);
            }}
            className={inputCls}
          >
            <option value="all">{t("admin.filterAll")}</option>
            <option value="user">{t("admin.roleUser")}</option>
            <option value="moderator">{t("admin.roleModerator")}</option>
            <option value="admin">{t("admin.roleAdmin")}</option>
          </Select>
        </label>
        <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            checked={suspendedOnly}
            onChange={(e) => {
              setSuspendedOnly(e.target.checked);
              setOffset(0);
            }}
            className="size-4 accent-primary"
          />
          {t("admin.suspendedOnly")}
        </label>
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
                <th scope="col" className={thCls}>{t("common.name")}</th>
                <th scope="col" className={thCls}>{t("common.email")}</th>
                <th scope="col" className={thCls}>{t("admin.colRole")}</th>
                <th scope="col" className={thCls}>{t("admin.colVerified")}</th>
                <th scope="col" className={thCls}>{t("admin.colStatus")}</th>
                <th scope="col" className={thCls}>{t("admin.colJoined")}</th>
                <th scope="col" className={thCls}>{t("admin.colActions")}</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {list.data.items.map((user: any) => (
                <tr role="row" key={user.id} className="border-b border-border last:border-0">
                  <RecordCell label={t("common.name")} className={tdCls}>
                    <span className="flex items-center gap-2">
                      <UserAvatar name={user.name} image={user.image} size="sm" />
                      <span>
                        <span className="block font-semibold">{user.name}</span>
                        {user.username && <span className="block text-xs text-muted-foreground">@{user.username}</span>}
                      </span>
                    </span>
                  </RecordCell>
                  <RecordCell label={t("common.email")} className={tdCls}>{user.email}</RecordCell>
                  <RecordCell label={t("admin.colRole")} className={tdCls}>{t(roleLabelKey(user.role))}</RecordCell>
                  <RecordCell label={t("admin.colVerified")} className={tdCls}>{user.verified ? t("admin.yes") : t("admin.no")}</RecordCell>
                  <RecordCell label={t("admin.colStatus")} className={tdCls}>
                    {user.suspended ? (
                      <span className="font-medium text-destructive">
                        {t("admin.statusSuspended")}
                        {user.suspendedUntil && (
                          <span className="block text-xs tabular-nums">{formatDate(user.suspendedUntil, language)}</span>
                        )}
                      </span>
                    ) : (
                      t("admin.statusActive")
                    )}
                  </RecordCell>
                  <RecordCell label={t("admin.colJoined")} className={`${tdCls} tabular-nums`}>{formatDate(user.createdAt, language)}</RecordCell>
                  <RecordCell label={t("admin.colActions")} className={tdCls}>
                    <Button
                      type="button"
                      size="sm"
                      variant={selectedId === user.id ? "default" : "outline"}
                      className="min-h-11 rounded-full font-semibold"
                      onClick={() => setSelectedId(selectedId === user.id ? null : user.id)}
                    >
                      {t("admin.actionDetails")}
                    </Button>
                  </RecordCell>
                </tr>
              ))}
            </tbody>
          </TableWrap>
          <Pager offset={offset} limit={LIMIT} total={list.data.total} onPage={setOffset} />
        </>
      )}

      {!selectedId && <p className="text-sm text-muted-foreground">{t("admin.selectUserHint")}</p>}

      {selectedId && (
        <section className={panelCls}>
          {detail.isPending ? (
            <LoadingLine />
          ) : detail.isError || !detail.data ? (
            <ErrorLine />
          ) : (
            <div className="space-y-5">
              <div>
                <SectionTitle>{detail.data.user.name}</SectionTitle>
                <p className="mt-1 text-sm text-muted-foreground">
                  {detail.data.user.email}
                  {" · "}
                  {t(roleLabelKey(detail.data.user.role))}
                  {" · "}
                  {t("admin.tabPosts")}: {formatNumber(detail.data.user.postCount)}
                  {" · "}
                  {t("admin.reportsAgainst")}: {formatNumber(detail.data.reportsAgainst)}
                </p>
                {detail.data.user.suspensionReason && (
                  <p className="mt-1 text-sm text-destructive">{detail.data.user.suspensionReason}</p>
                )}
              </div>

              <div className="flex flex-wrap items-end gap-3">
                {hasPermission(permissions, "users.role") && (
                  <label className={labelCls}>
                    {t("admin.colRole")}
                    <Select
                      value={detail.data.user.storedRole}
                      disabled={busy}
                      onChange={(e) =>
                        changeRole.mutate({
                          userId: detail.data!.user.id,
                          role: e.target.value as "user" | "moderator" | "admin",
                        })
                      }
                      className={inputCls}
                    >
                      <option value="user">{t("admin.roleUser")}</option>
                      <option value="moderator">{t("admin.roleModerator")}</option>
                      <option value="admin">{t("admin.roleAdmin")}</option>
                    </Select>
                  </label>
                )}
                {hasPermission(permissions, "users.verify") && (
                  <ConfirmButton
                    label={detail.data.user.verified ? t("admin.actionUnverify") : t("admin.actionVerify")}
                    disabled={busy}
                    onConfirm={() =>
                      setVerified.mutate({ userId: detail.data!.user.id, verified: !detail.data!.user.verified })
                    }
                  />
                )}
                {hasPermission(permissions, "users.suspend") && detail.data.user.suspended && (
                  <ConfirmButton
                    label={t("admin.actionUnsuspend")}
                    disabled={busy}
                    onConfirm={() => unsuspend.mutate({ userId: detail.data!.user.id })}
                  />
                )}
              </div>

              {(hasPermission(permissions, "users.suspend") || hasPermission(permissions, "users.warn")) && (
                <div className="flex flex-wrap items-end gap-3">
                  <label className={`${labelCls} min-w-56 flex-1`}>
                    {t("admin.reasonLabel")}
                    <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} className={inputCls} />
                  </label>
                  {hasPermission(permissions, "users.suspend") && (
                    <>
                      <label className={labelCls}>
                        {t("admin.suspendDays")}
                        <input
                          type="number"
                          min={1}
                          max={3650}
                          value={days}
                          onChange={(e) => setDays(Math.max(1, Number(e.target.value) || 1))}
                          className={`${inputCls} w-28`}
                        />
                      </label>
                      <ConfirmButton
                        label={t("admin.actionSuspend")}
                        variant="destructive"
                        disabled={busy || reason.trim().length < 2}
                        onConfirm={() =>
                          suspend.mutate({ userId: detail.data!.user.id, days, reason: reason.trim() })
                        }
                      />
                    </>
                  )}
                  {hasPermission(permissions, "users.warn") && (
                    <ConfirmButton
                      label={t("admin.actionWarn")}
                      disabled={busy || reason.trim().length < 2}
                      onConfirm={() => warn.mutate({ userId: detail.data!.user.id, reason: reason.trim() })}
                    />
                  )}
                </div>
              )}

              <div className="grid gap-4 lg:grid-cols-3">
                <div>
                  <h3 className="text-sm font-semibold">{t("admin.warningsList")}</h3>
                  {detail.data.warnings.length === 0 ? (
                    <p className="mt-2 text-sm text-muted-foreground">{t("admin.empty")}</p>
                  ) : (
                    <ul className="mt-2 space-y-2 text-sm">
                      {detail.data.warnings.map((warning: any) => (
                        <li key={warning.id} className="border-b border-border pb-2 last:border-0">
                          {warning.reason}
                          <span className="block text-xs text-muted-foreground tabular-nums">
                            {formatDate(warning.createdAt, language)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div>
                  <h3 className="text-sm font-semibold">{t("admin.badgesOfUser")}</h3>
                  {detail.data.badges.length === 0 ? (
                    <p className="mt-2 text-sm text-muted-foreground">{t("admin.empty")}</p>
                  ) : (
                    <ul className="mt-2 space-y-2 text-sm">
                      {detail.data.badges.map((badge: any) => (
                        <li key={badge.slug}>
                          {badge.icon ? `${badge.icon} ` : ""}
                          {badge.name}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div>
                  <h3 className="text-sm font-semibold">{t("admin.recentPosts")}</h3>
                  {detail.data.recentPosts.length === 0 ? (
                    <p className="mt-2 text-sm text-muted-foreground">{t("admin.empty")}</p>
                  ) : (
                    <ul className="mt-2 space-y-2 text-sm">
                      {detail.data.recentPosts.map((post: any) => (
                        <li key={post.id} className="border-b border-border pb-2 last:border-0">
                          <span className="line-clamp-2">{post.content}</span>
                          <span className="block text-xs text-muted-foreground tabular-nums">
                            {formatDate(post.createdAt, language)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
