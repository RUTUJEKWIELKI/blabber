import { useMutation, useQuery } from "@tanstack/react-query";
import { Select } from "@blabber/ui/components/select";
import { useState } from "react";

import { formatDate } from "@/lib/format";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

import {
  ConfirmButton,
  EmptyLine,
  ErrorLine,
  LoadingLine,
  Pager,
  RecordCell,
  TableWrap,
  inputCls,
  labelCls,
  tdCls,
  thCls,
  useAdminMutationOptions,
  type AdminPermissions,
} from "./shared";

const LIMIT = 30;

/** Stored report-reason enum values -> dictionary labels (extras.reason*). */
const REPORT_REASON_KEYS: Record<string, MessageKey> = {
  Spam: "extras.reasonSpam",
  "explicit_sexual_content": "extras.reasonExplicit",
  Harassment: "extras.reasonHarassment",
  "Hate speech": "extras.reasonHate",
  Misinformation: "extras.reasonMisinformation",
  Other: "extras.reasonOther",
};

/** Enforcement action enum values -> dictionary labels (admin.enforce*). */
const REPORT_ACTION_KEYS: Record<string, MessageKey> = {
  none: "admin.enforceNone",
  delete_post: "admin.enforceDeletePost",
  hide_post: "admin.enforceHidePost",
  warn_author: "admin.enforceWarnAuthor",
  suspend_author: "admin.enforceSuspendAuthor",
};

export function PostsTab() {
  const { t, formatNumber, language } = useI18n();
  const options = useAdminMutationOptions();
  const [query, setQuery] = useState("");
  const [reportedOnly, setReportedOnly] = useState(false);
  const [offset, setOffset] = useState(0);
  const list = useQuery(
    trpc.admin.listPosts.queryOptions({
      limit: LIMIT, offset, query: query.trim() || undefined, reportedOnly,
    }),
  );
  const deletePost = useMutation(trpc.admin.deletePost.mutationOptions(options));
  const setHidden = useMutation(trpc.admin.setPostHidden.mutationOptions(options));
  const busy = deletePost.isPending || setHidden.isPending;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className={`${labelCls} min-w-56 flex-1`}>
          {t("admin.tabPosts")}
          <input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setOffset(0);
            }}
            placeholder={t("admin.searchPosts")}
            className={inputCls}
          />
        </label>
        <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            checked={reportedOnly}
            onChange={(e) => {
              setReportedOnly(e.target.checked);
              setOffset(0);
            }}
            className="size-4 accent-primary"
          />
          {t("admin.reportedOnly")}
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
                <th scope="col" className={thCls}>{t("admin.colContent")}</th>
                <th scope="col" className={thCls}>{t("admin.colAuthor")}</th>
                <th scope="col" className={thCls}>{t("admin.colReports")}</th>
                <th scope="col" className={thCls}>{t("admin.colViews")}</th>
                <th scope="col" className={thCls}>{t("admin.colCreated")}</th>
                <th scope="col" className={thCls}>{t("admin.colActions")}</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {list.data.items.map((post: any) => (
                <tr role="row" key={post.id} className="border-b border-border last:border-0">
                  <RecordCell label={t("admin.colContent")} className={`${tdCls} max-w-md`}>
                    <span className="line-clamp-3">{post.content}</span>
                    {post.isReply && (
                      <span className="mt-1 block text-xs text-muted-foreground">{t("admin.postReply")}</span>
                    )}
                    {post.hidden && (
                      <span className="mt-1 block text-xs font-medium text-destructive">
                        {t("admin.statusHidden")}
                        {post.hiddenReason ? `: ${post.hiddenReason}` : ""}
                      </span>
                    )}
                  </RecordCell>
                  <RecordCell label={t("admin.colAuthor")} className={tdCls}>
                    {post.author.name}
                    {post.author.username && (
                      <span className="block text-xs text-muted-foreground">@{post.author.username}</span>
                    )}
                  </RecordCell>
                  <RecordCell label={t("admin.colReports")} className={`${tdCls} tabular-nums`}>{formatNumber(post.reportCount)}</RecordCell>
                  <RecordCell label={t("admin.colViews")} className={`${tdCls} tabular-nums`}>{formatNumber(post.viewCount)}</RecordCell>
                  <RecordCell label={t("admin.colCreated")} className={`${tdCls} tabular-nums`}>{formatDate(post.createdAt, language)}</RecordCell>
                  <RecordCell label={t("admin.colActions")} className={tdCls}>
                    <span className="flex flex-wrap gap-2">
                      <ConfirmButton
                        label={post.hidden ? t("admin.actionUnhide") : t("admin.actionHide")}
                        disabled={busy}
                        onConfirm={() => setHidden.mutate({ postId: post.id, hidden: !post.hidden })}
                      />
                      <ConfirmButton
                        label={t("common.delete")}
                        variant="destructive"
                        disabled={busy}
                        onConfirm={() => deletePost.mutate({ postId: post.id })}
                      />
                    </span>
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

function communityKindKey(kind: string): MessageKey {
  if (kind === "channel") return "admin.communityChannel";
  if (kind === "space") return "admin.communitySpace";
  return "admin.communityGroup";
}

export function CommunitiesTab() {
  const { t, formatNumber, language } = useI18n();
  const options = useAdminMutationOptions();
  const [kind, setKind] = useState<"all" | "group" | "channel" | "space">("all");
  const list = useQuery(trpc.admin.listCommunities.queryOptions({ limit: 50, offset: 0, kind }));
  const remove = useMutation(trpc.admin.deleteCommunity.mutationOptions(options));

  return (
    <div className="space-y-4">
      <label className={labelCls}>
        {t("admin.colKind")}
        <Select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} className={inputCls}>
          <option value="all">{t("admin.filterAll")}</option>
          <option value="group">{t("admin.communityGroup")}</option>
          <option value="channel">{t("admin.communityChannel")}</option>
          <option value="space">{t("admin.communitySpace")}</option>
        </Select>
      </label>
      {list.isPending ? (
        <LoadingLine />
      ) : list.isError || !list.data ? (
        <ErrorLine />
      ) : list.data.items.length === 0 ? (
        <EmptyLine />
      ) : (
        <TableWrap records>
          <thead role="rowgroup">
            <tr role="row" className="border-b border-border">
              <th scope="col" className={thCls}>{t("common.name")}</th>
              <th scope="col" className={thCls}>{t("admin.colKind")}</th>
              <th scope="col" className={thCls}>{t("admin.colOwner")}</th>
              <th scope="col" className={thCls}>{t("admin.colMembers")}</th>
              <th scope="col" className={thCls}>{t("admin.colMessages")}</th>
              <th scope="col" className={thCls}>{t("admin.colVisibility")}</th>
              <th scope="col" className={thCls}>{t("admin.colCreated")}</th>
              <th scope="col" className={thCls}>{t("admin.colActions")}</th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {list.data.items.map((item) => (
              <tr role="row" key={`${item.kind}-${item.id}`} className="border-b border-border last:border-0">
                <RecordCell label={t("common.name")} className={tdCls}>
                  <span className="font-semibold">{item.name ?? "—"}</span>
                  {item.description && (
                    <span className="block max-w-sm truncate text-xs text-muted-foreground">{item.description}</span>
                  )}
                </RecordCell>
                <RecordCell label={t("admin.colKind")} className={tdCls}>{t(communityKindKey(item.kind))}</RecordCell>
                <RecordCell label={t("admin.colOwner")} className={tdCls}>
                  {item.owner.name}
                  {item.owner.username && (
                    <span className="block text-xs text-muted-foreground">@{item.owner.username}</span>
                  )}
                </RecordCell>
                <RecordCell label={t("admin.colMembers")} className={`${tdCls} tabular-nums`}>{formatNumber(item.memberCount)}</RecordCell>
                <RecordCell label={t("admin.colMessages")} className={`${tdCls} tabular-nums`}>{formatNumber(item.messageCount)}</RecordCell>
                <RecordCell label={t("admin.colVisibility")} className={tdCls}>{item.isPublic ? t("admin.statusPublic") : t("admin.statusPrivate")}</RecordCell>
                <RecordCell label={t("admin.colCreated")} className={`${tdCls} tabular-nums`}>{formatDate(item.createdAt, language)}</RecordCell>
                <RecordCell label={t("admin.colActions")} className={tdCls}>
                  <ConfirmButton
                    label={t("common.delete")}
                    variant="destructive"
                    disabled={remove.isPending}
                    onConfirm={() =>
                      remove.mutate({ id: item.id, kind: item.kind as "group" | "channel" | "space" })
                    }
                  />
                </RecordCell>
              </tr>
            ))}
          </tbody>
        </TableWrap>
      )}
    </div>
  );
}

type Enforcement = "none" | "delete_post" | "hide_post" | "warn_author" | "suspend_author";

export function ReportsTab() {
  const { t, formatNumber, language } = useI18n();
  const options = useAdminMutationOptions();
  const [status, setStatus] = useState<"open" | "dismissed" | "actioned" | "all">("open");
  const [offset, setOffset] = useState(0);
  const [enforcement, setEnforcement] = useState<Record<string, Enforcement>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const list = useQuery(trpc.admin.listReports.queryOptions({ limit: LIMIT, offset, status }));
  const review = useMutation(trpc.admin.reviewReport.mutationOptions(options));

  const statusKey = (value: string): MessageKey =>
    value === "dismissed" ? "admin.statusDismissed" : value === "actioned" ? "admin.statusActioned" : "admin.statusOpen";

  return (
    <div className="space-y-4">
      <label className={labelCls}>
        {t("admin.colStatus")}
        <Select
          value={status}
          onChange={(e) => {
            setStatus(e.target.value as typeof status);
            setOffset(0);
          }}
          className={inputCls}
        >
          <option value="open">{t("admin.statusOpen")}</option>
          <option value="dismissed">{t("admin.statusDismissed")}</option>
          <option value="actioned">{t("admin.statusActioned")}</option>
          <option value="all">{t("admin.filterAll")}</option>
        </Select>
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
                <th scope="col" className={thCls}>{t("admin.colReason")}</th>
                <th scope="col" className={thCls}>{t("admin.colContent")}</th>
                <th scope="col" className={thCls}>{t("admin.colReporter")}</th>
                <th scope="col" className={thCls}>{t("admin.colStatus")}</th>
                <th scope="col" className={thCls}>{t("admin.colActions")}</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {list.data.items.map((report: any) => (
                <tr role="row" key={report.id} className="border-b border-border last:border-0">
                  <RecordCell label={t("admin.colReason")} className={tdCls}>
                    <span className="font-semibold">{REPORT_REASON_KEYS[report.reason] ? t(REPORT_REASON_KEYS[report.reason]!) : report.reason}</span>
                    {report.details && <span className="block max-w-xs text-xs text-muted-foreground">{report.details}</span>}
                    <span className="block text-xs text-muted-foreground tabular-nums">
                      {formatDate(report.createdAt, language)}
                    </span>
                  </RecordCell>
                  <RecordCell label={t("admin.colContent")} className={`${tdCls} max-w-md`}>
                    <span className="line-clamp-3">{report.post.content}</span>
                    <span className="mt-1 block text-xs text-muted-foreground">
                      {report.post.author.name}
                      {report.post.author.username ? ` @${report.post.author.username}` : ""}
                      {" · "}
                      {t("admin.colReports")}: {formatNumber(report.post.reportCount)}
                    </span>
                  </RecordCell>
                  <RecordCell label={t("admin.colReporter")} className={tdCls}>
                    {report.reporter.name}
                    {report.reporter.username && (
                      <span className="block text-xs text-muted-foreground">@{report.reporter.username}</span>
                    )}
                  </RecordCell>
                  <RecordCell label={t("admin.colStatus")} className={tdCls}>
                    {t(statusKey(report.status))}
                    {report.action !== "none" && (
                      <span className="block text-xs text-muted-foreground">{REPORT_ACTION_KEYS[report.action] ? t(REPORT_ACTION_KEYS[report.action]!) : report.action}</span>
                    )}
                    {report.reviewNote && (
                      <span className="block max-w-xs text-xs text-muted-foreground">{report.reviewNote}</span>
                    )}
                  </RecordCell>
                  <RecordCell label={t("admin.colActions")} className={tdCls}>
                    <span className="flex min-w-0 flex-col gap-2">
                      <label className="text-xs font-medium">
                        {t("admin.enforcement")}
                        <Select
                          value={enforcement[report.id] ?? "none"}
                          onChange={(e) =>
                            setEnforcement((prev) => ({ ...prev, [report.id]: e.target.value as Enforcement }))
                          }
                          className={inputCls}
                        >
                          <option value="none">{t("admin.enforceNone")}</option>
                          <option value="delete_post">{t("admin.enforceDeletePost")}</option>
                          <option value="hide_post">{t("admin.enforceHidePost")}</option>
                          <option value="warn_author">{t("admin.enforceWarnAuthor")}</option>
                          <option value="suspend_author">{t("admin.enforceSuspendAuthor")}</option>
                        </Select>
                      </label>
                      <input
                        value={notes[report.id] ?? ""}
                        onChange={(e) => setNotes((prev) => ({ ...prev, [report.id]: e.target.value }))}
                        placeholder={t("admin.noteLabel")}
                        maxLength={500}
                        className={inputCls}
                        aria-label={t("admin.noteLabel")}
                      />
                      <span className="flex flex-wrap gap-2">
                        <ConfirmButton
                          label={t("admin.actionUphold")}
                          disabled={review.isPending}
                          onConfirm={() =>
                            review.mutate({
                              reportId: report.id,
                              decision: "action",
                              enforcement: enforcement[report.id] ?? "none",
                              note: notes[report.id]?.trim() || undefined,
                            })
                          }
                        />
                        <ConfirmButton
                          label={t("admin.actionDismiss")}
                          disabled={review.isPending}
                          onConfirm={() =>
                            review.mutate({
                              reportId: report.id,
                              decision: "dismiss",
                              note: notes[report.id]?.trim() || undefined,
                            })
                          }
                        />
                      </span>
                    </span>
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

function appealKindKey(kind: string): MessageKey {
  if (kind === "warning") return "admin.appealKindWarning";
  if (kind === "post_removal") return "admin.appealKindPostRemoval";
  if (kind === "other") return "admin.appealKindOther";
  return "admin.appealKindSuspension";
}

export function AppealsTab({ permissions }: { permissions: AdminPermissions }) {
  const { t, language } = useI18n();
  const options = useAdminMutationOptions();
  const [status, setStatus] = useState<"open" | "accepted" | "rejected" | "all">("open");
  const [offset, setOffset] = useState(0);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [lift, setLift] = useState(true);
  const list = useQuery(trpc.admin.listAppeals.queryOptions({ limit: LIMIT, offset, status }));
  const review = useMutation(trpc.admin.reviewAppeal.mutationOptions(options));
  void permissions;

  const statusKey = (value: string): MessageKey =>
    value === "accepted" ? "admin.statusAccepted" : value === "rejected" ? "admin.statusRejected" : "admin.statusOpen";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className={labelCls}>
          {t("admin.colStatus")}
          <Select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as typeof status);
              setOffset(0);
            }}
            className={inputCls}
          >
            <option value="open">{t("admin.statusOpen")}</option>
            <option value="accepted">{t("admin.statusAccepted")}</option>
            <option value="rejected">{t("admin.statusRejected")}</option>
            <option value="all">{t("admin.filterAll")}</option>
          </Select>
        </label>
        <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={lift} onChange={(e) => setLift(e.target.checked)} className="size-4 accent-primary" />
          {t("admin.appealLiftSuspension")}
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
                <th scope="col" className={thCls}>{t("admin.colKind")}</th>
                <th scope="col" className={thCls}>{t("admin.colSubject")}</th>
                <th scope="col" className={thCls}>{t("admin.colStatus")}</th>
                <th scope="col" className={thCls}>{t("admin.colActions")}</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {list.data.items.map((appeal: any) => (
                <tr role="row" key={appeal.id} className="border-b border-border last:border-0">
                  <RecordCell label={t("common.name")} className={tdCls}>
                    {appeal.user.name}
                    <span className="block text-xs text-muted-foreground">{appeal.user.email}</span>
                    {appeal.user.suspended && (
                      <span className="block text-xs font-medium text-destructive">{t("admin.statusSuspended")}</span>
                    )}
                  </RecordCell>
                  <RecordCell label={t("admin.colKind")} className={tdCls}>{t(appealKindKey(appeal.kind))}</RecordCell>
                  <RecordCell label={t("admin.colSubject")} className={`${tdCls} max-w-md`}>
                    <span className="font-semibold">{appeal.subject}</span>
                    <span className="mt-1 line-clamp-4 block text-muted-foreground">{appeal.body}</span>
                    <span className="mt-1 block text-xs text-muted-foreground tabular-nums">
                      {formatDate(appeal.createdAt, language)}
                    </span>
                  </RecordCell>
                  <RecordCell label={t("admin.colStatus")} className={tdCls}>
                    {t(statusKey(appeal.status))}
                    {appeal.reviewNote && (
                      <span className="block max-w-xs text-xs text-muted-foreground">{appeal.reviewNote}</span>
                    )}
                  </RecordCell>
                  <RecordCell label={t("admin.colActions")} className={tdCls}>
                    <span className="flex min-w-0 flex-col gap-2">
                      <input
                        value={notes[appeal.id] ?? ""}
                        onChange={(e) => setNotes((prev) => ({ ...prev, [appeal.id]: e.target.value }))}
                        placeholder={t("admin.reviewNote")}
                        maxLength={1000}
                        className={inputCls}
                        aria-label={t("admin.reviewNote")}
                      />
                      <span className="flex flex-wrap gap-2">
                        <ConfirmButton
                          label={t("admin.actionAccept")}
                          disabled={review.isPending}
                          onConfirm={() =>
                            review.mutate({
                              appealId: appeal.id,
                              decision: "accepted",
                              note: notes[appeal.id]?.trim() || undefined,
                              liftSuspension: lift,
                            })
                          }
                        />
                        <ConfirmButton
                          label={t("admin.actionReject")}
                          variant="destructive"
                          disabled={review.isPending}
                          onConfirm={() =>
                            review.mutate({
                              appealId: appeal.id,
                              decision: "rejected",
                              note: notes[appeal.id]?.trim() || undefined,
                              liftSuspension: false,
                            })
                          }
                        />
                      </span>
                    </span>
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
