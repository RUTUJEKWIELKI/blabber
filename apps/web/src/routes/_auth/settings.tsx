import { WorkspaceHeading } from "@/components/workspace-heading";
import { PublicPolicyLinks } from "@/components/public-policy-links";
import { AccountKind } from "@/components/account-kind";
import { Button } from "@blabber/ui/components/button";
import { useMediaQuery } from "@blabber/ui/components/overlay";
import { Select } from "@blabber/ui/components/select";
import { Input } from "@blabber/ui/components/input";
import { Label } from "@blabber/ui/components/label";
import { Textarea } from "@blabber/ui/components/textarea";
import { useForm } from "@tanstack/react-form";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowLeft, ArrowUpRight, ChevronDown, ChevronRight, ChartNoAxesColumn, CircleAlert, Compass, KeyRound, Palette, Search, ShieldCheck, UserRound, Settings2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import z from "zod";

import { UserAvatar } from "@/components/user-avatar";
import { AccountSecuritySection } from "@/components/account/account-section";
import { BotOAuthAppsSection } from "@/components/account/bot-oauth-apps-section";
import { BotTokensSection } from "@/components/account/bot-tokens-section";
import { PasskeySection } from "@/components/account/passkey-section";
import { CommunityInvites } from "@/components/account/community-invites";
import { TrashSection } from "@/components/account/trash-section";
import { useFullscreen } from "@/components/fullscreen-overlay";
import { RichText } from "@/components/rich-text";
import { RichTextToolbar, useRichTextEditor } from "@/components/rich-text-toolbar";
import { AccountSection, AppearanceSection, AuthorStatsSection, DiscoverySection, ProfileExtrasSection, SafetySection } from "@/components/settings-sections";
import { getSessionCached } from "@/lib/auth-client";
import { profileFormValues, shouldPrefillProfileForm, type ProfileFormValues } from "@/lib/profile-form";
import { isHttpUrl } from "@/lib/safe-url";
import { translate, useI18n, type MessageKey } from "@/lib/i18n";
import { optionalEnumParam } from "@/lib/search-params";
import { pageScroller } from "@/lib/page-scroll";
import { getLanguage } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";
import { SETTINGS_SECTIONS, SETTINGS_SECTION_LABELS, type SettingsSection, searchSettings, isSettingsAnchor } from "@/lib/settings-directory";
import { nativeDevicePath, nativeProductionDmEnabled } from "@/lib/e2ee/native-dm-config";
import { nativeDmAccountCopy } from "@/lib/i18n/native-dm-account";
import { nativeDeviceWorkspaceCopy } from "@/lib/i18n/native-device-workspace";
import { settingsWorkspaceCopy } from "@/lib/i18n/settings-workspace";
import "./settings-workspace.css";

const SETTINGS_ICONS = {
  profile: UserRound, appearance: Palette, discovery: Compass,
  safety: ShieldCheck, account: Settings2, activity: ChartNoAxesColumn,
};

const SETTINGS_GROUPS = [
  ["beta5.navPersonalize", ["profile", "appearance", "discovery"]],
  ["nav.groupAccount", ["safety", "account", "activity"]],
] as const satisfies readonly (readonly [MessageKey, readonly SettingsSection[]])[];

function KeySettingsLink() {
  const {language} = useI18n();
  return <a href={nativeDevicePath} data-settings-key-link className="flex min-h-11 items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
    <KeyRound aria-hidden="true" className="size-5 shrink-0 text-primary-text"/>
    <span className="min-w-0 flex-1"><strong className="block text-sm">{nativeDeviceWorkspaceCopy(language).title}</strong><small className="block text-muted-foreground">{nativeDmAccountCopy(language).title}</small></span>
    <ChevronRight aria-hidden="true" className="size-4 shrink-0 rtl:rotate-180 text-muted-foreground"/>
  </a>;
}

const ACCOUNT_DESTINATIONS = [
  ["settings-account-security", "account.title"],
  ["settings-account-passkeys", "beta1.passkeyTitle"],
  ["settings-account-sessions", "settings.activeSessions"],
  ["settings-account-bots", "botTokens.title"],
  ["settings-account-export", "settings.exportTitle"],
  ["settings-account-trash", "beta1.trashTitle"],
] as const satisfies readonly (readonly [string, MessageKey])[];

export const Route = createFileRoute("/_auth/settings")({
  component: SettingsPage,
  // A12: each settings area is linkable (?section=safety) instead of
  // one giant scroll. Unknown values fall back to the default view.
  validateSearch: z.object({ section: optionalEnumParam(SETTINGS_SECTIONS) }),
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.settings") }] }),
});

const GENDERS = ["Female", "Male", "Non-binary", "Other", "Prefer not to say"] as const;
const GENDER_LABEL_KEYS: Record<(typeof GENDERS)[number], MessageKey> = {
  Female: "auth.genderFemale",
  Male: "auth.genderMale",
  "Non-binary": "auth.genderNonBinary",
  Other: "auth.genderOther",
  "Prefer not to say": "auth.genderPreferNot",
};

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `validation.maxChars:${max}`)
    .transform((value) => value || null);

const settingsSchema = z.object({
  name: z.string().trim().min(2, "validation.nameMin").max(50, "validation.nameLong"),
  username: z
    .string()
    .trim()
    .min(3, "validation.usernameMin")
    .max(20, "validation.usernameMax")
    .regex(/^[a-zA-Z0-9_]+$/, "validation.usernameChars")
    .transform((value) => value.toLowerCase()),
  bio: optionalText(160),
  isBusiness: z.boolean(),
  website: z
    .string()
    .trim()
    .refine(
      (value) => value === "" || (isHttpUrl(value) && value.length <= 200),
      "validation.website",
    )
    .transform((value) => value || null),
  country: optionalText(60),
  city: optionalText(60),
  gender: z
    .string()
    .refine(
      (value) => value === "" || (GENDERS as readonly string[]).includes(value),
      "validation.gender",
    )
    .transform((value) => value || null),
  dateOfBirth: z
    .string()
    .refine(
      (value) => value === "" || !Number.isNaN(Date.parse(value)),
      "validation.dobValid",
    )
    .refine(
      (value) => value === "" || new Date(value) <= new Date(),
      "validation.dobFuture",
    ),
});

type FormValues = z.infer<typeof settingsSchema>;

/** Bio editor with the shared formatting toolbar and a live preview. */
function BioEditor({
  value,
  onChange,
  onBlur,
  disabled,
  hasErrors,
}: {
  value: string;
  onChange: (value: string) => void;
  onBlur: () => void;
  disabled: boolean;
  hasErrors: boolean;
}) {
  const { t } = useI18n();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const editor = useRichTextEditor({ value, onChange, textareaRef });
  const fullscreen = useFullscreen<HTMLDivElement>();
  return (
    <div
      ref={fullscreen.ref}
      className={`${fullscreen.className} ${fullscreen.isFullscreen ? "overflow-y-auto bg-card p-4" : "rounded-xl border border-input bg-card focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/15"}`}
    >
      <RichTextToolbar
        editor={editor}
        variant="composer"
        disabled={disabled}
        className="border-b border-border p-1"
        fullscreen={{ isFullscreen: fullscreen.isFullscreen, onToggle: () => void fullscreen.toggle() }}
      />
      <Textarea
        id="settings-bio"
        name="bio"
        ref={textareaRef}
        className="min-h-24 px-3 py-3 text-base border-transparent focus-visible:ring-inset"
        placeholder={t("auth.bioPlaceholder")}
        maxLength={160}
        disabled={disabled}
        aria-invalid={hasErrors}
        aria-describedby={hasErrors ? "settings-bio-error" : "settings-bio-hint"}
        value={value}
        onBlur={onBlur}
        onChange={(event) => editor.onValueChange(event.target.value)}
        onKeyDown={(event) => editor.handleKeyDown(event)}
      />
      {value.trim() && (
        <figure className="rounded-b-xl border-t border-border bg-muted/50 px-3 py-3 text-body">
          <figcaption className="mb-1 text-xs font-medium text-muted-foreground">{t("social.preview")}</figcaption>
          <RichText content={value} mode="inline" />
        </figure>
      )}
    </div>
  );
}

function SettingsPage() {
  const { t, tMessage, tError, formatNumber, language } = useI18n();
  const copy = settingsWorkspaceCopy(language);
  const navigate = useNavigate();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { session } = Route.useRouteContext();
  const { section: sectionParam } = Route.useSearch();
  const hash = useLocation({select:location=>location.hash});
  const [settingsSearch, setSettingsSearch] = useState("");
  const [jumpSerial, setJumpSerial] = useState(0);
  const searchInput = useRef<HTMLInputElement>(null);
  const matches = searchSettings(settingsSearch,language);
  const phone = useMediaQuery("(width < 48rem)");
  const section = sectionParam ?? (phone ? undefined : "profile");
  const heading = useRef<HTMLHeadingElement>(null);
  const previous = useRef({ phone, section });
  const directoryHistoryIndex = useRef<number | null>(null);
  // Only move focus after an in-place phone navigation, never on a resize,
  // initial load or a direct link to a particular account control.
  useEffect(() => {
    const before = previous.current;
    previous.current = { phone, section };
    if (!phone || !before.phone || before.section === section || window.location.hash) return;
    if (section) {
      window.scrollTo({ top: 0, behavior: "instant" });
      heading.current?.focus({ preventScroll: true });
    } else {
      document.getElementById(`settings-link-${before.section}`)?.focus();
    }
  }, [phone, section]);
  const sectionNavigate = Route.useNavigate();
  // Defer unrelated reads on direct links. After a panel is opened it stays
  // mounted so switching tabs does not discard an edit. Sensitive account
  // controls below deliberately still unmount when the account tab is left.
  const [visited, setVisited] = useState<ReadonlySet<SettingsSection>>(() => new Set(section ? [section] : []));
  useEffect(() => {
    if (!section) return;
    setVisited((previous) => previous.has(section) ? previous : new Set([...previous, section]));
  }, [section]);
  const hasOpened = (id: SettingsSection) => id === section || visited.has(id);
  // Mirrors the two/three-column switcher and desktop rail in index.css.
  const rail = useMediaQuery("(min-width: 80rem)");
  const wideGrid = useMediaQuery("(min-width: 36rem)");
  const columns = rail ? 1 : wideGrid ? 3 : 2;
  const selectSection = (id: SettingsSection) => {
    // A sticky desktop tab is still clickable while viewing the bottom
    // of a long panel. Open the next panel at its heading, without
    // remounting the form or interfering with deep-link restoration.
    if (section !== id) {
      const scroller = pageScroller();
      if (scroller instanceof HTMLElement) scroller.scrollTop = 0;
      else window.scrollTo({top:0,behavior:"instant"});
    }
    void sectionNavigate({ search: { section: id }, hash:"", replace: true });
  };
  // Cross-category search results can land before their query-backed heading
  // has rendered. Only ever focus allowlisted controls, cancel when the user
  // chooses another target, and do not leave a perpetual observer behind.
  useEffect(()=>{
    if(!section || !hash || !isSettingsAnchor(section,hash))return;
    const panel=document.getElementById(`settings-panel-${section}`); if(!panel)return;
    let completed=false; let observer:MutationObserver|undefined;
    let frame=0; let timeout=0;
    const stop=()=>{completed=true;observer?.disconnect();cancelAnimationFrame(frame);clearTimeout(timeout);document.removeEventListener("pointerdown",stop);document.removeEventListener("keydown",stop);};
    const focusTarget=()=>{
      if(completed)return;
      const target=document.getElementById(hash);
      if(!target||!panel.contains(target)||target.closest("[hidden]")||target.matches(":disabled"))return;
      if(target.tabIndex<0 && !target.hasAttribute("tabindex"))target.setAttribute("tabindex","-1");
      target.focus({preventScroll:true});
      if(document.activeElement!==target)return;
      target.scrollIntoView?.({block:"start",behavior:"instant"});stop();
    };
    frame=requestAnimationFrame(focusTarget);
    observer=new MutationObserver(focusTarget); observer.observe(panel,{subtree:true,childList:true,attributes:true,attributeFilter:["hidden","disabled"]});
    document.addEventListener("pointerdown",stop,{once:true});document.addEventListener("keydown",stop,{once:true});
    timeout=window.setTimeout(stop,6000);
    return stop;
  },[section,hash,jumpSerial]);
  const user = session.data!.user;

  const updateProfile = useMutation(
    trpc.user.updateProfile.mutationOptions({
      onSuccess: async (saved) => {
        toast.success(t("settingsPage.profileUpdated"));
        // Refresh the cached owner profile with the server result so
        // the rest of the app shows the saved values immediately,
        // then invalidate everything else that embeds them.
        queryClient.setQueryData(trpc.user.profile.queryKey({ userId: user.id }), saved);
        await getSessionCached({ force: true });
        await queryClient.invalidateQueries();
        await router.invalidate();
        await navigate({ to: "/profile/$profileId", params: { profileId: user.id } });
      },
    }),
  );

  // The profile query is the source of truth for prefill. Session
  // additional fields can be missing/stale (username set via the API
  // after sign-in), which left Username empty here despite the
  // account having one — and saving would have cleared it.
  const profileQuery = useQuery({
    ...trpc.user.profile.queryOptions({ userId: user.id }),
    // The phone directory uses the session avatar. Leave unrelated reads
    // idle until the user actually opens the editor or account controls.
    enabled: hasOpened("profile") || section === "account",
  });
  const profileLoaded = Boolean(profileQuery.data);
  const prefilledRef = useRef(false);
  const loadedValuesRef = useRef<ProfileFormValues | null>(null);

  const form = useForm({
    // First paint only; replaced by the profile DTO once it loads.
    defaultValues: profileFormValues(user) as FormValues,
    validators: { onBlur: settingsSchema, onSubmit: settingsSchema },
    onSubmit: async ({ value }) => {
      try {
        await updateProfile.mutateAsync({
          name: value.name.trim(),
          username: value.username.trim().toLowerCase(),
          bio: value.bio,
          isBusiness: value.isBusiness,
          website: value.website,
          country: value.country,
          city: value.city,
          gender: value.gender,
          dateOfBirth: value.dateOfBirth ? `${value.dateOfBirth}T12:00:00.000Z` : null,
        });
      } catch {
        // The mutation error is surfaced below the form.
      }
    },
  });

  useEffect(() => {
    if (!profileQuery.data) return;
    const values = profileFormValues(profileQuery.data);
    if (
      shouldPrefillProfileForm({
        alreadyPrefilled: prefilledRef.current,
        profileLoaded,
        formDirty: form.state.isDirty,
      })
    ) {
      form.reset(values as FormValues);
    }
    if (!prefilledRef.current) {
      prefilledRef.current = true;
      loadedValuesRef.current = values;
    }
    // Prefill once on first load; later invalidations must not
    // overwrite edits in progress.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileLoaded]);

  const renderField = (
    name: Exclude<keyof FormValues, "isBusiness">,
    label: string,
    options: {
      type?: string;
      placeholder?: string;
      autoComplete?: string;
      maxLength?: number;
      hint?: string;
    } = {},
  ) => (
    <form.Field name={name}>
      {(field) => {
        const hasErrors = field.state.meta.errors.length > 0;
        return (
          <div className="space-y-2">
            <Label htmlFor={`settings-${name}`}>{label}</Label>
            <Input
              id={`settings-${name}`}
              name={name}
              type={options.type}
              placeholder={options.placeholder}
              autoComplete={options.autoComplete}
              maxLength={options.maxLength}
              disabled={!profileLoaded}
              aria-required={name === "username" ? true : undefined}
              className="min-h-11 text-base"
              aria-invalid={hasErrors}
              aria-describedby={hasErrors ? `settings-${name}-error` : options.hint ? `settings-${name}-hint` : undefined}
              value={String(field.state.value ?? "")}
              onBlur={field.handleBlur}
              onChange={(event) => field.handleChange(event.target.value)}
            />
            {options.hint && (
              <p id={`settings-${name}-hint`} className="text-sm text-muted-foreground">{options.hint}</p>
            )}
            {hasErrors && (
              <p id={`settings-${name}-error`} className="text-sm text-destructive" role="alert">
                {field.state.meta.errors.map((error) => tMessage(error?.message)).join(" ")}
              </p>
            )}
          </div>
        );
      }}
    </form.Field>
  );

  return (
    <>
      <section
        className="settings-layout settings-workbench"
        onFocusCapture={({ target }) => {
          if (!(target instanceof HTMLElement) || !window.matchMedia("(width < 48rem)").matches) return;
          // WebKit can leave the focused control behind the fixed mobile rail.
          window.requestAnimationFrame(() => {
            if (document.activeElement !== target) return;
            const navigation = document.querySelector<HTMLElement>(".social-navigation");
            if (!navigation || getComputedStyle(navigation).position !== "fixed") return;
            const overlap = target.getBoundingClientRect().bottom + 8 - navigation.getBoundingClientRect().top;
            if (overlap > 0) window.scrollBy({ top: overlap, behavior: "instant" });
          });
        }}
      >
        <WorkspaceHeading
          className="settings-workbench-heading col-span-full"
          subtitle={phone && section ? copy.description[section] : copy.intro}
          icon={phone && section ? SETTINGS_ICONS[section] : Settings2}
          headingRef={heading}
          title={t(phone && section ? SETTINGS_SECTION_LABELS[section] : "nav.settings")}
          before={phone && section && (
              <Link
                to="/settings"
                search={{}}
                replace
                className="settings-breadcrumb"
                onClick={(event) => {
                  // Return to the existing index entry when possible; a direct
                  // deep link must never send the user out of settings.
                  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                  const start = directoryHistoryIndex.current;
                  if (start !== null && router.state.location.state.__TSR_index === start + 1 && !window.location.hash) {
                    event.preventDefault();
                    router.history.back();
                  }
                }}
              >
                <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
                {t("nav.settings")}
              </Link>
          )}
          actions={(!phone || !section) && (
            <Link
            to="/profile/$profileId"
            params={{ profileId: user.id }}
            aria-label={t("settingsPage.backToProfile")}
            className="settings-profile-link settings-workbench-profile"
          >
            <UserAvatar name={profileQuery.data?.name ?? user.name} image={profileQuery.data?.image ?? user.image} size="sm" />
            <span className="settings-account-identity min-w-0"><strong className="block truncate">{profileQuery.data?.name ?? user.name}</strong><small className="block truncate text-muted-foreground">{t("settingsPage.backToProfile")}</small></span>
            <ArrowUpRight aria-hidden="true" className="size-4 shrink-0" />
          </Link>)}
        />
        {(!phone || !section) && <section className="settings-search-workbench col-span-full" aria-label={copy.search}>
          <form className="settings-search-field" role="search" onSubmit={event=>{
            event.preventDefault();const result=matches[0];if(!result)return;
            if(result.documentHref){window.location.assign(result.documentHref);return;}
            if(phone && !section)directoryHistoryIndex.current=router.state.location.state.__TSR_index;
            setSettingsSearch("");
            if(section===result.section && hash===(result.anchor??"")){
              if(result.anchor)setJumpSerial(value=>value+1);
              else requestAnimationFrame(()=>heading.current?.focus());
            }
            void sectionNavigate({search:{section:result.section},hash:result.anchor??"",replace:!phone});
          }}>
            <Search aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
            <label htmlFor="settings-directory-search" className="sr-only">{copy.search}</label>
            <input id="settings-directory-search" ref={searchInput} type="search" autoComplete="off" value={settingsSearch} onChange={event=>setSettingsSearch(event.target.value)} placeholder={copy.search} onKeyDown={event=>{if(event.key==="Escape"&&settingsSearch){event.preventDefault();setSettingsSearch("");}}} />
            {settingsSearch && <button type="button" className="settings-search-clear" aria-label={t("common.cancel")} onClick={()=>{setSettingsSearch("");searchInput.current?.focus();}}><X aria-hidden="true" className="size-4" /></button>}
          </form>
          {settingsSearch.trim() && <section aria-label={copy.results} className="settings-search-results">
            <p className="settings-search-caption" role="status">{matches.length ? `${copy.results} · ${formatNumber(matches.length)}` : copy.empty}</p>
            {matches.length>0 && <ul aria-label={copy.results}>
              {matches.map(result=>{const Icon=SETTINGS_ICONS[result.section];if(result.documentHref)return <li key={result.documentHref}><a href={result.documentHref} className="settings-search-result"><KeyRound className="size-4 shrink-0 text-primary-text" aria-hidden="true"/><strong>{result.label}</strong><ChevronRight aria-hidden="true" className="size-4 shrink-0 rtl:rotate-180"/></a></li>;return <li key={`${result.section}:${result.anchor??""}:${result.label}`}>
                <Link to="/settings" search={{section:result.section}} hash={result.anchor??""} replace={!phone} className="settings-search-result" onClick={event=>{
                  if(event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
                  if(phone && !section)directoryHistoryIndex.current=router.state.location.state.__TSR_index;
                  setSettingsSearch("");
                  // When already on this exact URL the route won't rerun its focus effect.
                  if(section===result.section && hash===(result.anchor??"")){
                    if(result.anchor)setJumpSerial(value=>value+1);
                    else requestAnimationFrame(()=>heading.current?.focus());
                  }
                }}><Icon className="size-4 shrink-0 text-primary-text" aria-hidden="true"/><span><strong>{result.label}</strong>{result.anchor&&<small>{t(SETTINGS_SECTION_LABELS[result.section])}</small>}</span><ChevronRight aria-hidden="true" className="size-4 shrink-0 rtl:rotate-180 text-muted-foreground" /></Link>
              </li>;})}
            </ul>}
          </section>}
        </section>}
        {phone && !section && (
          <nav className="grid min-w-0 gap-4" aria-label={t("settingsPage.sectionsLabel")}>
            {SETTINGS_GROUPS.map(([label, ids]) => (
              <section key={label} aria-labelledby={`settings-group-${ids[0]}`} className="min-w-0">
                <h2 id={`settings-group-${ids[0]}`} className="px-3 pb-2 text-xs font-semibold tracking-wide text-muted-foreground">{t(label)}</h2>
                <div className="settings-mobile-index">
                {ids.map((id) => {
                  const Icon = SETTINGS_ICONS[id];
                  return (
                    <Link
                      key={id}
                      id={`settings-link-${id}`}
                      to="/settings"
                      search={{ section: id }}
                      aria-labelledby={`settings-label-${id}`}
                      aria-describedby={`settings-hint-${id}`}
                      onClick={() => { directoryHistoryIndex.current = router.state.location.state.__TSR_index; }}
                    >
                      <Icon className="settings-category-icon" aria-hidden="true" />
                      <span className="min-w-0">
                        <strong id={`settings-label-${id}`}>{t(SETTINGS_SECTION_LABELS[id])}</strong>
                        <small id={`settings-hint-${id}`}>{copy.description[id]}</small>
                      </span>
                      <ChevronRight className="size-4 text-muted-foreground rtl:rotate-180" aria-hidden="true" />
                    </Link>
                  );
                })}
                </div>
                {ids[0] === "safety" && nativeProductionDmEnabled() && <KeySettingsLink/>}
              </section>
            ))}
          </nav>
        )}
        {!phone && <nav
          className="settings-tabs settings-workbench-tabs min-w-0"
          role="tablist"
          aria-orientation={rail ? "vertical" : "horizontal"}
          aria-label={t("settingsPage.sectionsLabel")}
          onKeyDown={(event) => {
            if (event.altKey || event.ctrlKey || event.metaKey) return;
            const count = SETTINGS_SECTIONS.length;
            const index = SETTINGS_SECTIONS.indexOf(section ?? "profile");
            const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
            let target: number;
            switch (event.key) {
              case "Home": target = 0; break;
              case "End": target = count - 1; break;
              case "ArrowLeft": target = index + (rtl ? 1 : -1); break;
              case "ArrowRight": target = index + (rtl ? -1 : 1); break;
              case "ArrowUp": target = index - columns; break;
              case "ArrowDown": target = index + columns; break;
              default: return;
            }
            event.preventDefault();
            const next = SETTINGS_SECTIONS[(target + count) % count]!;
            selectSection(next);
            document.getElementById(`settings-tab-${next}`)?.focus();
          }}
        >
          {SETTINGS_GROUPS.map(([label,ids])=><div className="settings-tab-cluster" role="presentation" key={label}>
            <p className="settings-tab-cluster-label" aria-hidden="true">{t(label)}</p>
            {ids.map((id) => {
            const Icon = SETTINGS_ICONS[id];
            return (
              <button
                key={id}
                type="button"
                role="tab"
                id={`settings-tab-${id}`}
                aria-selected={section === id}
                aria-controls={`settings-panel-${id}`}
                onClick={() => selectSection(id)}
                tabIndex={section === id ? 0 : -1}
                className="settings-tab settings-workbench-tab"
              >
                <Icon className="settings-tab-icon" aria-hidden="true" />
                <span className="min-w-0"><strong className="block font-semibold">{t(SETTINGS_SECTION_LABELS[id])}</strong>
                  <small aria-hidden="true" className="settings-tab-description text-xs leading-snug text-muted-foreground">{copy.description[id]}</small></span>
              </button>
            );
          })}</div>)}
        </nav>}

        <div
          role={phone ? "group" : "tabpanel"}
          id="settings-panel-profile"
          aria-label={phone ? t(SETTINGS_SECTION_LABELS.profile) : undefined}
          aria-labelledby={phone ? undefined : "settings-tab-profile"}
          hidden={section !== "profile"}
        >
        {hasOpened("profile") && <>
        <form
          noValidate
          className="settings-panel space-y-4 sm:space-y-5"
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            void form.handleSubmit();
          }}
        >
          <header className="settings-panel-heading">
            <div className="min-w-0"><h2 className="v3-section-title">{t("settingsPage.title")}</h2>
            <p className="mt-1 text-sm leading-6 text-muted-foreground">{t("settingsPage.subtitle")}</p></div>
            <form.Subscribe selector={state=>state.isDirty}>{dirty=>dirty ? <span className="settings-draft-mark" role="status">{copy.unsaved}</span>:null}</form.Subscribe>
          </header>
          <form.Subscribe selector={state=>[state.values.name,state.values.username] as const}>{([name,username])=>(
            <div className="settings-profile-preview"><UserAvatar name={name||user.name} image={profileQuery.data?.image??user.image} size="lg" />
              <div className="min-w-0"><strong className="block wrap-anywhere text-lg">{name||user.name}</strong>{username&&<small className="block wrap-anywhere text-muted-foreground" dir="ltr">@{username}</small>}</div>
            </div>
          )}</form.Subscribe>
          {!profileLoaded && !profileQuery.isError && (
            <p role="status" className="text-sm text-muted-foreground">
              {t("design.loadingProfile")}
            </p>
          )}
          {profileQuery.isError && (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive" role="alert">
              <p>{t("profilePage.countsError")}</p>
              <Button type="button" variant="outline" className="min-h-11 rounded-full font-medium" onClick={() => void profileQuery.refetch()}>
                {t("common.tryAgain")}
              </Button>
            </div>
          )}
          <form.Field name="isBusiness">
            {field => <AccountKind business={field.state.value} onChange={field.handleChange} disabled={!profileLoaded} />}
          </form.Field>
          <section className="grid gap-4 sm:grid-cols-2">
            {renderField("name", t("common.name"), { autoComplete: "name", placeholder: t("auth.namePlaceholder") })}
            {renderField("username", t("common.username"), {
              autoComplete: "username",
              placeholder: t("auth.usernamePlaceholder"),
              maxLength: 20,
              hint: t("auth.usernameHint"),
            })}
          </section>

          <form.Field name="bio">
            {(field) => {
              const hasErrors = field.state.meta.errors.length > 0;
              return (
                <div className="space-y-2">
                  <Label htmlFor="settings-bio">{t("common.bio")}</Label>
                  <BioEditor
                    value={String(field.state.value ?? "")}
                    onChange={(value) => field.handleChange(value)}
                    onBlur={field.handleBlur}
                    disabled={!profileLoaded}
                    hasErrors={hasErrors}
                  />
                  <div className="flex items-center justify-between gap-3">
                    <p id="settings-bio-hint" className="text-sm text-muted-foreground">{t("auth.bioHint")}</p>
                    <p className="shrink-0 text-xs tabular-nums text-muted-foreground" aria-hidden="true">
                      {formatNumber(String(field.state.value ?? "").length)}/{formatNumber(160)}
                    </p>
                  </div>
                  {hasErrors && (
                    <p id="settings-bio-error" className="text-sm text-destructive" role="alert">
                      {field.state.meta.errors.map((error) => tMessage(error?.message)).join(" ")}
                    </p>
                  )}
                </div>
              );
            }}
          </form.Field>

          {renderField("website", t("common.website"), {
            type: "url",
            autoComplete: "url",
            placeholder: "https://example.com",
          })}

          <div className="grid gap-5 border-t border-border pt-5 sm:grid-cols-2">
            {renderField("country", t("common.country"), {
              autoComplete: "country-name",
              placeholder: t("auth.countryPlaceholder"),
              maxLength: 60,
            })}
            {renderField("city", t("common.city"), {
              autoComplete: "address-level2",
              placeholder: t("auth.cityPlaceholder"),
              maxLength: 60,
            })}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <form.Field name="gender">
              {(field) => {
                const hasErrors = field.state.meta.errors.length > 0;
                return (
                  <div className="space-y-2">
                    <Label htmlFor="settings-gender">{t("common.gender")}</Label>
                    <Select
                      id="settings-gender"
                      name="gender"
                      className="min-h-11 w-full min-w-0 border-input text-base"
                      disabled={!profileLoaded}
                      aria-invalid={hasErrors}
                      aria-describedby={hasErrors ? "settings-gender-error" : undefined}
                      value={String(field.state.value ?? "")}
                      onBlur={field.handleBlur}
                      onChange={(event) => field.handleChange(event.target.value)}
                    >
                      <option value="">{t("auth.genderPreferNot")}</option>
                      {GENDERS.map((gender) => (
                        <option key={gender} value={gender}>
                          {t(GENDER_LABEL_KEYS[gender])}
                        </option>
                      ))}
                    </Select>
                    {hasErrors && (
                      <p id="settings-gender-error" className="text-sm text-destructive" role="alert">
                        {field.state.meta.errors.map((error) => tMessage(error?.message)).join(" ")}
                      </p>
                    )}
                  </div>
                );
              }}
            </form.Field>
            {renderField("dateOfBirth", t("common.dateOfBirth"), { type: "date" })}
          </div>

          {updateProfile.isError && (
            <div
              className="flex gap-3 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
              role="alert"
            >
              <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <p>{tError(updateProfile.error)}</p>
            </div>
          )}

          <div className="settings-save-bar flex flex-wrap items-center justify-end gap-2 border-t border-border pt-5">
            <form.Subscribe selector={(state) => [state.isSubmitting, state.isDirty] as const}>
              {([isSubmitting, isDirty]) => (
                <>
                  <Button
                    variant="ghost"
                    className="min-h-11 rounded-full font-semibold"
                    type="button"
                    disabled={!isDirty || isSubmitting || updateProfile.isPending}
                    onClick={() => {
                      // Cancel discards edits back to the loaded
                      // profile values (leaving is the back link).
                      if (loadedValuesRef.current) form.reset(loadedValuesRef.current as FormValues);
                    }}
                  >
                    {t("common.cancel")}
                  </Button>
                  <Button
                    type="submit"
                    className="min-h-11 rounded-full px-4 font-semibold sm:px-5"
                    disabled={!profileLoaded || isSubmitting || updateProfile.isPending}
                  >
                    {isSubmitting || updateProfile.isPending ? t("common.saving") : t("settingsPage.saveChanges")}
                  </Button>
                </>
              )}
            </form.Subscribe>
          </div>
        </form>

        <ProfileExtrasSection key={user.id} user={user} />
        </>}
        </div>
        <div
          role={phone ? "group" : "tabpanel"}
          id="settings-panel-appearance"
          aria-label={phone ? t(SETTINGS_SECTION_LABELS.appearance) : undefined}
          aria-labelledby={phone ? undefined : "settings-tab-appearance"}
          hidden={section !== "appearance"}
        >
          {hasOpened("appearance") && <AppearanceSection />}
        </div>
        <div
          role={phone ? "group" : "tabpanel"}
          id="settings-panel-discovery"
          aria-label={phone ? t(SETTINGS_SECTION_LABELS.discovery) : undefined}
          aria-labelledby={phone ? undefined : "settings-tab-discovery"}
          hidden={section !== "discovery"}
        >
          {hasOpened("discovery") && <DiscoverySection user={user} />}
        </div>
        <div
          role={phone ? "group" : "tabpanel"}
          id="settings-panel-safety"
          aria-label={phone ? t(SETTINGS_SECTION_LABELS.safety) : undefined}
          aria-labelledby={phone ? undefined : "settings-tab-safety"}
          hidden={section !== "safety"}
        >
          {hasOpened("safety") && <>
            <SafetySection viewerId={user.id} />
            <PublicPolicyLinks className="mt-4 rounded-2xl border border-border bg-card p-4" />
          </>}
        </div>
        <div
          role={phone ? "group" : "tabpanel"}
          id="settings-panel-account"
          aria-label={phone ? t(SETTINGS_SECTION_LABELS.account) : undefined}
          aria-labelledby={phone ? undefined : "settings-tab-account"}
          hidden={section !== "account"}
        >
          {section === "account" && (
            <>
              {nativeProductionDmEnabled() && <KeySettingsLink/>}
              <details className="settings-directory">
                <summary>
                  <span>{t("settingsPage.sectionsLabel")}</span>
                  <ChevronDown aria-hidden="true" className="size-4" />
                </summary>
                <nav aria-label={t("settings.accountTitle")}>
                  {ACCOUNT_DESTINATIONS.map(([id, label]) => (
                    <a href={`#${id}`} key={id}>{t(label)}</a>
                  ))}
                </nav>
              </details>
              <Link
                to="/developers"
                id="settings-account-developers"
                className="flex min-h-11 items-center gap-3 rounded-2xl border border-border bg-card p-4 font-semibold shadow-(--shadow-card) hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
              >
                <Settings2 aria-hidden="true" className="size-5 shrink-0 text-primary-text" />
                {t("nav.developers")}
                <ArrowUpRight aria-hidden="true" className="ml-auto size-5 shrink-0 text-muted-foreground" />
              </Link>
              <AccountSection />
              <CommunityInvites ownerId={user.id} />
              <AccountSecuritySection user={user} />
              <PasskeySection />
              <BotTokensSection ownerId={user.id} isPrivate={profileQuery.data?.isPrivate} />
              <BotOAuthAppsSection ownerId={user.id} />
              <TrashSection />
            </>
          )}
        </div>
        <div
          role={phone ? "group" : "tabpanel"}
          id="settings-panel-activity"
          aria-label={phone ? t(SETTINGS_SECTION_LABELS.activity) : undefined}
          aria-labelledby={phone ? undefined : "settings-tab-activity"}
          hidden={section !== "activity"}
        >
          {hasOpened("activity") && <AuthorStatsSection />}
        </div>
      </section>
    </>
  );
}
