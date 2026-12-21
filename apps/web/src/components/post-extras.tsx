import { isRestrictedPostLabel } from "@blabber/auth/content-policy";
import { Button } from "@blabber/ui/components/button";
import { Select } from "@blabber/ui/components/select";
import { OverlayPortal } from "@blabber/ui/components/overlay";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { BarChart3, Eye, Flag, History, Repeat2, X } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { RichText } from "@/components/rich-text";
import { UserAvatar } from "@/components/user-avatar";
import { postCardSvg } from "@/lib/features";
import { formatDateTime, formatPercent, formatRelativeTime } from "@/lib/format";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { useModal } from "@/lib/use-modal";
import { trpc } from "@/utils/trpc";
import type { FeedPost } from "./post-card";

export function useFocusTrap(open: boolean, onClose: () => void) {
  return useModal(open, onClose);
}

export function SimpleDialog({ open, title, onClose, children, footer }: { open: boolean; title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode }) {
  const { t } = useI18n();
  const ref = useFocusTrap(open, onClose);
  if (!open) return null;
  // Portal: dialogs opened from a post card must escape its
  // content-visibility paint containment (see overlay system docs).
  // The panel is a flex column capped by the viewport: the header
  // (title + close) and the optional footer (primary actions) are
  // always visible, only the body between them scrolls. Previously
  // the whole panel scrolled at 85dvh, so on shorter screens the
  // bottom actions were cut off below the fold with a scrollbar.
  return (
    <OverlayPortal>
    <div className="fixed inset-0 z-(--layer-overlay) flex items-end justify-center bg-black/50 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:items-center" role="presentation" onClick={onClose}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title} className="flex max-h-[calc(100dvh-2rem)] w-full max-w-lg flex-col overflow-hidden rounded-[14px] border border-border bg-card text-card-foreground shadow-(--shadow-dialog) sm:max-h-[92dvh]" onClick={(e) => e.stopPropagation()}>
        <div className="flex shrink-0 items-start justify-between gap-4 px-5 pt-5 pb-3">
          <h2 className="min-w-0 text-[17px] leading-6 font-semibold tracking-[-0.01em] wrap-anywhere">{title}</h2>
          <Button type="button" variant="ghost" size="icon-sm" className="-mt-2 -mr-2 min-h-11 min-w-11 shrink-0 rounded-full text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={t("common.closeDialog")} onClick={onClose}><X className="size-4" aria-hidden="true" /></Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5">{children}</div>
        {footer ? <div className="shrink-0 border-t border-border px-5 py-3">{footer}</div> : null}
      </div>
    </div>
    </OverlayPortal>
  );
}

export function QuotedPost({ post }: { post: NonNullable<FeedPost["quotedPost"]> }) {
  const { language } = useI18n();
  if (isRestrictedPostLabel({ content: post.content })) return null;
  return (
    <Link to="/posts/$postId" params={{ postId: post.id }} className="mt-2.5 block rounded-[12px] border border-border bg-background p-3.5 transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
      <p className="flex min-w-0 items-center gap-2 text-[15px] leading-5 break-words">
        <UserAvatar name={post.author.name} image={post.author.image} className="size-6 shrink-0 text-[10px]" />
        <span className="min-w-0 truncate"><span className="font-semibold">{post.author.name}</span>{post.author.username && <span className="text-[13px] text-muted-foreground"> @{post.author.username}</span>}<span className="text-[13px] text-muted-foreground"> · {formatRelativeTime(post.createdAt, language)}</span></span>
      </p>
      <div className="mt-0.5 text-[15px] leading-[1.45] font-normal break-words"><RichText content={post.content} interactive={false} /></div>
      {post.imageUrl && <img src={post.imageUrl} alt={post.imageAlt ?? ""} className="mt-2 aspect-[16/10] max-h-64 w-full rounded-[12px] border border-border object-cover" loading="lazy" decoding="async" />}
    </Link>
  );
}

export function PollView({ post }: { post: FeedPost }) {
  const { t, tError, language } = useI18n();
  const queryClient = useQueryClient();
  const votingRef = useRef(false);
  const vote = useMutation(trpc.post.votePoll.mutationOptions({
    onSuccess: async () => { toast.success(t("extras.voteSaved")); await queryClient.invalidateQueries(); },
    onError: (e) => toast.error(tError(e)),
  }));
  if (!post.poll) return null;
  const ended = post.poll.endsAt ? new Date(post.poll.endsAt) < new Date() : false;
  return (
    <div className="mt-3" role="group" aria-label={t("composer.poll")}>
      <p className="flex items-center gap-2 text-[13px] font-medium text-muted-foreground"><BarChart3 className="size-4" aria-hidden="true" /> {!post.poll.endsAt
          ? t("count.votes", { count: post.poll.totalVotes })
          : ended
            ? t("extras.pollVotesEnded", { votes: t("count.votes", { count: post.poll.totalVotes }) })
            : t("extras.pollVotesEnds", { votes: t("count.votes", { count: post.poll.totalVotes }), date: formatRelativeTime(post.poll.endsAt, language) })}</p>
      <div className="mt-2 space-y-2">
        {post.poll.options.map((option) => (
          <button key={option.id} type="button" disabled={ended || vote.isPending} aria-pressed={post.poll?.myOptionId === option.id}
            onClick={() => {
              if (votingRef.current || vote.isPending) return;
              votingRef.current = true;
              vote.mutate(
                { postId: post.id, optionId: option.id },
                { onSettled: () => { votingRef.current = false; } },
              );
            }}
            className={`relative min-h-11 w-full cursor-pointer overflow-hidden rounded-[12px] border px-3 text-left text-[15px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-default ${post.poll?.myOptionId === option.id ? "border-primary" : "border-border hover:border-primary/60 hover:bg-primary/5"}`}>
            <span aria-hidden="true" className="post-poll-fill absolute inset-0 origin-left bg-primary/15 rtl:origin-right" style={{ transform: `scaleX(${Math.min(100, Math.max(0, option.percent)) / 100})` }} />
            <span className="relative flex justify-between gap-3"><span className={`min-w-0 break-words ${post.poll?.myOptionId === option.id ? "font-semibold" : ""}`}>{option.label}</span><span className="shrink-0 text-[13px] tabular-nums text-muted-foreground">{formatPercent(option.percent / 100, language, 2)}</span></span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function PostMedia({ post }: { post: FeedPost }) {
  return (<>
    {post.imageUrl && <img src={post.imageUrl} alt={post.imageAlt ?? ""} className="mt-2.5 aspect-[16/10] max-h-[28rem] w-full rounded-[12px] border border-border object-cover" loading="lazy" decoding="async" />}
    {post.linkUrl && (
      <a href={post.linkUrl} target="_blank" rel="noreferrer" className="mt-2.5 flex gap-3 rounded-[12px] border border-border bg-background p-3.5 transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
        {post.linkImage && <img src={post.linkImage} alt="" className="size-16 shrink-0 rounded-[12px] border border-border object-cover" loading="lazy" />}
        <span className="min-w-0">
          <span className="block truncate text-[15px] font-semibold">{post.linkTitle || post.linkUrl}</span>
          {post.linkDescription && <span className="mt-0.5 line-clamp-2 block text-sm leading-5 text-muted-foreground">{post.linkDescription}</span>}
          <span className="mt-0.5 block truncate text-[13px] text-muted-foreground">{post.linkUrl}</span>
        </span>
      </a>
    )}
  </>);
}

export function LikersDialog({ post, open, onClose }: { post: FeedPost; open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const query = useQuery({ ...trpc.post.likers.queryOptions({ id: post.id, limit: 30 }), enabled: open });
  return <SimpleDialog open={open} title={t("extras.likedBy")} onClose={onClose}>
    {query.isPending ? <p role="status" className="text-sm text-muted-foreground">{t("extras.loadingPeople")}</p>
    : query.isError ? <p role="alert" className="text-sm text-destructive">{t("extras.couldNotLoadLikers")}</p>
    : !query.data?.length ? <p className="text-sm text-muted-foreground">{t("extras.noLikes")}</p>
    : <ul className="space-y-1">{(query.data as unknown as any[]).map((person: any) => (
      <li key={person.id}><Link to="/users/$userId" params={{ userId: person.id }} onClick={onClose} className="-mx-2 flex min-h-11 items-center gap-3 rounded-[12px] px-2 py-2 transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring"><UserAvatar name={person.name} image={person.image} className="size-10 text-sm" /><span className="min-w-0"><span className="block truncate text-[15px] font-semibold">{person.name}</span>{person.username && <span className="block text-sm text-muted-foreground">@{person.username}</span>}</span></Link></li>))}</ul>}
  </SimpleDialog>;
}

export function EditHistoryDialog({ post, open, onClose }: { post: FeedPost; open: boolean; onClose: () => void }) {
  const { t, language } = useI18n();
  const query = useQuery({ ...trpc.post.editHistory.queryOptions({ id: post.id }), enabled: open });
  return <SimpleDialog open={open} title={t("post.editHistory")} onClose={onClose}>
    {query.isPending ? <p role="status" className="text-sm text-muted-foreground">{t("extras.loadingHistory")}</p>
    : !query.data?.length ? <p className="text-sm text-muted-foreground">{t("extras.noPreviousVersions")}</p>
    : <ol className="space-y-4">{(query.data as unknown as any[]).map((row: any) => <li key={row.id} className="border-l-2 border-border pl-3"><p className="text-[13px] text-muted-foreground">{formatDateTime(row.createdAt, language)}</p><div className="mt-1 text-[15px] leading-[1.45] font-normal break-words"><RichText content={row.content} /></div></li>)}</ol>}
  </SimpleDialog>;
}

export function ReportDialog({ post, open, onClose }: { post: FeedPost; open: boolean; onClose: () => void }) {
  const { t, tError } = useI18n();
  const [reason, setReason] = useState("Spam");
  const [details, setDetails] = useState("");
  const mutation = useMutation(trpc.post.report.mutationOptions({
    onSuccess: () => { setDetails(""); setReason("Spam"); toast.success(t("extras.reportSent")); onClose(); },
    onError: (e) => toast.error(tError(e)),
  }));
  return <SimpleDialog open={open} title={t("post.reportPost")} onClose={onClose}>
    <form onSubmit={(e) => { e.preventDefault(); if (!mutation.isPending) mutation.mutate({ id: post.id, reason, details: details || undefined }); }} className="space-y-4">
      <label className="block text-sm font-medium">{t("extras.reason")}
        <Select value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1 min-h-11 w-full rounded-[12px] border border-border bg-card px-3 text-base outline-none focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
          {([["Spam", "extras.reasonSpam"], ["explicit_sexual_content", "extras.reasonExplicit"], ["Harassment", "extras.reasonHarassment"], ["Hate speech", "extras.reasonHate"], ["Misinformation", "extras.reasonMisinformation"], ["Other", "extras.reasonOther"]] as const).map(([value, label]) => <option key={value} value={value}>{t(label as MessageKey)}</option>)}
        </Select></label>
      <label className="block text-sm font-medium">{t("extras.detailsOptional")}
        <textarea value={details} onChange={(e) => setDetails(e.target.value)} maxLength={500} rows={3} className="mt-1 w-full rounded-[12px] border border-border bg-card px-3 py-2 text-base outline-none focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" /></label>
      <p className="flex gap-2 text-sm text-muted-foreground"><Flag className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> {t("extras.reportNote")}</p>
      <Button type="submit" className="min-h-11 rounded-full bg-primary px-5 font-semibold text-primary-foreground hover:bg-primary/90 disabled:border-transparent disabled:bg-primary/50 disabled:text-primary-foreground" disabled={mutation.isPending}>{mutation.isPending ? t("extras.sending") : t("extras.sendReport")}</Button>
    </form>
  </SimpleDialog>;
}

export function downloadPostCard(post: FeedPost) {
  const blob = new Blob([postCardSvg(post)], { type: "image/svg+xml" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = `incommon-post-${post.id}.svg`; a.click();
  URL.revokeObjectURL(url);
}
export { Eye, History, Repeat2 };
