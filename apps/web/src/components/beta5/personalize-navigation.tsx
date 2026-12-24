import { IconButton } from "@blabber/ui/components/button";
import { Input } from "@blabber/ui/components/input";
import { Select } from "@blabber/ui/components/select";
import { ArrowDown, ArrowUp, ChevronDown, Keyboard, PanelLeft } from "lucide-react";

import { orderModules, type Personalization } from "@/lib/beta5";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { moreDestinations, moreGroups } from "@/lib/more-navigation";
import { CUSTOMIZABLE_SHORTCUTS, type ShortcutError } from "@/lib/shortcuts";

export const DEFAULT_PAGES = [
  "home", "explore", "search", "notifications", "messages", "bookmarks",
  "profile", "common", "media",
] as const;

const pageLabels: Record<typeof DEFAULT_PAGES[number], MessageKey> = {
  home: "nav.homeShort", explore: "nav.explore", search: "nav.search",
  notifications: "nav.notifications", messages: "nav.messages", bookmarks: "nav.bookmarks",
  profile: "nav.profile", common: "beta5.navCommon", media: "beta5.navMedia",
};

type EditorProps = {
  prefs: Personalization;
  update: (changes: Partial<Personalization>) => void;
};

const links = moreDestinations.map(d => d.page);
// Physical key of the app's fixed navigation chord, not translated copy.
const GO_KEY = "g";

export function NavigationEditor({ prefs, update }: EditorProps) {
  const { t, formatNumber } = useI18n();
  const { sidebar, hiddenModules } = prefs;
  const hidden = new Set([...(sidebar.hidden ?? []), ...hiddenModules]);
  // Use exactly the shell's order *before* filtering hidden links.
  const order = orderModules(links, { order: sidebar.order });

  function move(page: string, neighbor: string | undefined) {
    if (!neighbor) return;
    const next = [...order];
    const a = next.indexOf(page);
    const b = next.indexOf(neighbor);
    next[a] = neighbor;
    next[b] = page;
    update({ sidebar: { ...sidebar, order: next } });
  }

  function show(page: string, visible: boolean) {
    // Older clients wrote the smaller hiddenModules enum. Read both, but
    // use sidebar.hidden for new links without widening the API or hiding
    // anything from the permanent navigation rail.
    const next = new Set(sidebar.hidden?.filter(id => order.includes(id)));
    if (visible) next.delete(page);
    else next.add(page);
    update({
      hiddenModules: hiddenModules.filter(id => id !== page),
      sidebar: { ...sidebar, hidden: [...next] },
    });
  }

  return (
    <section className="settings-panel @container" aria-labelledby="more-title">
      <header className="flex items-center gap-2">
        <PanelLeft className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <h2 className="v3-section-title" id="more-title" tabIndex={-1}>{t("beta5.persSidebar")}</h2>
      </header>
      <p className="v3-subtitle">{t("beta5.persSidebarBody")}</p>
      <section className="mt-4 divide-y divide-border">
        {moreGroups.map(({ title, pages, icon: Icon }) => {
          const group = order.filter(id => pages.some(page => page === id));
          return (
            <details key={title} className="group py-1">
              <summary className="flex min-h-12 min-w-0 cursor-pointer list-none items-center gap-2 rounded-lg px-2 text-sm font-semibold hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
                <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                {t(title)}
                <small className="ms-auto shrink-0 text-sm font-normal text-muted-foreground tabular-nums" dir="ltr">
                  {formatNumber(group.filter(id => !hidden.has(id)).length)} / {formatNumber(group.length)}
                </small>
                <ChevronDown className="size-4 shrink-0 group-open:rotate-180" aria-hidden="true" />
              </summary>
              <ol className="mb-2 divide-y divide-border rounded-xl bg-muted/40">
                {group.map((page, index) => {
                  const link = moreDestinations.find(d => d.page === page)!;
                  const name = t(link.label);
                  return (
                    <li key={page} className="flex items-center gap-1 px-2 py-1 @sm:px-4">
                      <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-sm has-checked:font-medium">
                        <input type="checkbox" className="size-4 shrink-0 accent-primary"
                          checked={!hidden.has(page)} onChange={event => show(page, event.target.checked)} />
                        <link.icon className="hidden size-4 shrink-0 text-muted-foreground @sm:block" aria-hidden="true" />
                        {name}
                      </label>
                      <IconButton type="button" variant="ghost" label={t("beta5.persMoveUp", { name })}
                        disabled={index === 0} onClick={() => move(page, group[index - 1])}>
                        <ArrowUp aria-hidden="true" />
                      </IconButton>
                      <IconButton type="button" variant="ghost" label={t("beta5.persMoveDown", { name })}
                        disabled={index === group.length - 1} onClick={() => move(page, group[index + 1])}>
                        <ArrowDown aria-hidden="true" />
                      </IconButton>
                    </li>
                  );
                })}
              </ol>
            </details>
          );
        })}
      </section>
      <section className="grid items-center gap-3 border-t border-border pt-5 @md:grid-cols-2">
        <label htmlFor="start-page" className="text-sm font-semibold">{t("beta5.persDefaultPage")}</label>
        <Select id="start-page" value={prefs.defaultPage} aria-label={t("beta5.persDefaultPage")}
          options={DEFAULT_PAGES.map(page => ({ value: page, label: t(pageLabels[page]) }))}
          onValueChange={defaultPage => update({ defaultPage })} />
      </section>
    </section>
  );
}

export function ShortcutEditor({ prefs, update, errors }: EditorProps & { errors: Record<string, ShortcutError> }) {
  const { t } = useI18n();
  return (
    <section className="settings-panel @container" aria-labelledby="keys-title">
      <header className="flex items-center gap-2">
        <Keyboard className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <h2 className="v3-section-title" id="keys-title" tabIndex={-1}>{t("beta5.persShortcuts")}</h2>
      </header>
      <p className="v3-subtitle" id="keys-hint">{t("beta5.persShortcutHint")}</p>
      <ul className="mt-4 grid gap-x-8 gap-y-2 @xl:grid-cols-2">
        {CUSTOMIZABLE_SHORTCUTS.map(({ id, labelKey, defaultKey }) => {
          const error = errors[id];
          const errorId = `shortcut-error-${id}`;
          return (
            <li key={id} className="min-w-0">
              <label className="flex min-w-0 items-center gap-2 text-sm font-medium">
                <span className="min-w-0 wrap-anywhere">{t(labelKey)}</span>
                <kbd className="ms-auto rounded-md border border-border bg-muted px-2 py-1 text-xs" aria-hidden="true">{GO_KEY}</kbd>
                <small className="text-sm" aria-hidden="true">+</small>
                <Input value={prefs.shortcuts[id] ?? ""} maxLength={1} placeholder={defaultKey}
                  aria-label={t("beta5.persShortcutLabel", { name: t(labelKey) })} aria-invalid={error ? true : undefined}
                  aria-describedby={error ? `keys-hint ${errorId}` : "keys-hint"} autoComplete="off" autoCapitalize="none"
                  className="w-11 shrink-0 px-0 text-center font-mono"
                  onChange={event => {
                    const value = event.target.value.trim().toLowerCase();
                    const shortcuts = { ...prefs.shortcuts };
                    // The save endpoint accepts 1–3 chars; an absent key,
                    // not an empty string, restores the built-in shortcut.
                    if (value) shortcuts[id] = value;
                    else delete shortcuts[id];
                    update({ shortcuts });
                  }} />
              </label>
              {error && (
                <p id={errorId} role="alert" className="mt-1 text-sm text-destructive">
                  {error.kind === "invalid"
                    ? t("beta5.persShortcutInvalid")
                    : t("beta5.persShortcutConflict", { key: error.key, name: t(error.conflictsWith.labelKey) })}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
