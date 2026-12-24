import { Button } from "@blabber/ui/components/button";
import { createFileRoute } from "@tanstack/react-router";
import { CalendarClock, FileText, Trash2 } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { ArchiveSearch } from "@/components/archive-search";
import { searchLocalDrafts } from "@/lib/draft-search";
import { PostComposer } from "@/components/post-composer";
import { deleteLocalDraft, deletePublishedCopies, listLocalDrafts, type LocalDraft } from "@/lib/drafts";
import { PostFeed } from "@/components/post-feed";
import { undoToast } from "@/components/undo-toast";
import { RoomHeading } from "@/components/room-heading";
import SocialAppShell from "@/components/social-app-shell";
import { formatDateTime } from "@/lib/format";
import { translate, useI18n } from "@/lib/i18n";
import { archiveLabels } from "@/lib/i18n/archive";
import { getLanguage } from "@/lib/preferences";
import { RichText } from "@/components/rich-text";

export const Route = createFileRoute("/_auth/drafts")({
  component: DraftsPage,
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.drafts") }] }),
});
function DraftsPage() {
  const { t, language } = useI18n();
  const { session } = Route.useRouteContext();
  const user = session.data!.user;
  const labels = archiveLabels(language);
  // Listing is a pure read: opening /drafts never rewrites a draft or
  // its updatedAt (A04). Only show drafts attributable to this account.
  const [drafts, setDrafts] = useState<LocalDraft[]>(() => listLocalDrafts(window.localStorage, user.id));
  const refresh = () => setDrafts(listLocalDrafts(window.localStorage, user.id));
  const [editing, setEditing] = useState<LocalDraft | null>(null);
  const [search, setSearch] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const matches = useMemo(() => searchLocalDrafts(drafts, search), [drafts, search]);
  // Filtering must not tear down the editor or its unsaved text.
  const visibleDrafts = editing && !matches.some(draft => draft.key === editing.key)
    ? drafts.filter(draft => draft.key === editing.key || matches.includes(draft))
    : matches;
  function clearSearch() {
    setSearch("");
    searchInput.current?.focus();
  }
  return (
    <SocialAppShell activePage="drafts">
      <section className="py-6 sm:py-8">
        <RoomHeading title={t("drafts.title")} subtitle={t("drafts.subtitle")} icon={FileText} />
        <h2 className="mt-5 flex items-center gap-2 text-[17px] leading-6 font-semibold"><FileText className="size-5 text-primary-text" aria-hidden="true" /> {t("drafts.local")}</h2>
        {(drafts.length > 0 || search) && (
          <ArchiveSearch label={labels.draftSearch} clearLabel={labels.clear} value={search} onChange={setSearch} onClear={clearSearch} inputRef={searchInput} />
        )}
        {search.trim() && matches.length === 0 && (
          <p role="status" className="mt-3 rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{labels.noDrafts}</p>
        )}
        {drafts.length === 0 && !search ? <p className="mt-3 rounded-2xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">{t("drafts.none")}</p>
        : visibleDrafts.length > 0 && <ul className="mt-3 space-y-3">{visibleDrafts.map((draft) => (
          <li key={draft.key} className="rounded-2xl border border-border bg-card shadow-(--shadow-card) p-4">
            {draft.options.articleTitle && <h3 className="mb-1 text-[15px] leading-5 font-semibold wrap-anywhere">{draft.options.articleTitle}</h3>}
            {draft.content && <div className="min-w-0 text-sm leading-6 wrap-anywhere"><RichText content={draft.content} mode="snippet" /></div>}
            <p className="mt-2 text-xs leading-5 text-muted-foreground">{draft.parentId ? t("drafts.replyDraft") : t("drafts.postDraft")}{draft.options.imageUrl || draft.options.gallery?.length ? ` · ${t("composer.image")}` : ""}{draft.options.showPoll ? ` · ${t("composer.poll")}` : ""}{draft.duplicateCount > 1 ? ` · ${t("drafts.duplicates", { count: draft.duplicateCount })}` : ""}{draft.updatedAt ? ` · ${t("drafts.savedAt", { date: formatDateTime(draft.updatedAt, language) })}` : ""}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button type="button" size="sm" className="min-h-11 rounded-full font-semibold" aria-expanded={editing?.key === draft.key} onClick={() => { setEditing(editing?.key === draft.key ? null : draft); refresh(); }}>{editing?.key === draft.key ? t("drafts.closeEditor") : t("drafts.editPublish")}</Button>
              <Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full font-semibold" onClick={() => {
                // Deleting a draft was instant and irreversible.
                // Snapshot the raw records (incl. legacy sidecars)
                // so Undo restores them byte for byte.
                const snapshot = draft.duplicateKeys.flatMap((key) =>
                  [key, `${key}:updated`, `${key}:meta`]
                    .map((k) => [k, window.localStorage.getItem(k)] as const)
                    .filter((entry): entry is readonly [string, string] => entry[1] !== null),
                );
                for (const key of draft.duplicateKeys) deleteLocalDraft(window.localStorage, key);
                refresh();
                if (editing?.key === draft.key) setEditing(null);
                undoToast({
                  message: t("drafts.deleted"),
                  undoLabel: t("design.undo"),
                  onUndo: () => {
                    for (const [k, value] of snapshot) window.localStorage.setItem(k, value);
                    refresh();
                  },
                });
              }}><Trash2 className="size-4" aria-hidden="true" /> {t("common.delete")}</Button>
            </div>
            {editing?.key === draft.key && <PostComposer key={draft.key} currentUser={user} parentId={draft.parentId ?? undefined} initialContent={draft.content} initialOptions={draft.options} draftKey={draft.key} className="mt-4" onPosted={() => {
              deletePublishedCopies(window.localStorage, draft);
              refresh();
              setEditing(current => current?.key === draft.key ? null : current);
            }} />}
          </li>))}</ul>}
        <h2 className="mt-7 flex items-center gap-2 text-[17px] leading-6 font-semibold"><CalendarClock className="size-5 text-primary-text" aria-hidden="true" /> {t("drafts.scheduled")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t("drafts.scheduledBody")}</p>
        <ScheduledActions userId={user.id} />
      </section>
    </SocialAppShell>
  );
}
function ScheduledActions({ userId }: { userId: string }) {
  const { t } = useI18n();
  return (
    <div className="mt-3 overflow-hidden rounded-2xl border border-border bg-card shadow-(--shadow-card)">
      <PostFeed currentUserId={userId} scheduledOnly emptyTitle={t("drafts.nothingScheduled")} emptyDescription={t("drafts.nothingScheduledBody")} />
    </div>
  );
}
