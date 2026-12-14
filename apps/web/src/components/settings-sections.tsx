import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, KeyRound, MonitorSmartphone, Shield } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { BANNER_STYLES, ProfileHeader, type Profile } from "@/components/profile-header";
import { authClient } from "@/lib/auth-client";
import {
  getAccent, getContrast, getLanguage, getReduceMotion, getSoundNotifications, getTextSize, getTimeFormat,
  setAccent, setContrast, setLanguage, setReduceMotion, setSoundNotifications, setTextSize, setTimeFormat,
} from "@/lib/preferences";
import { trpc } from "@/utils/trpc";

function Section({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="mt-6 rounded-panel border border-border bg-card p-5 sm:p-6">
      <h2 className="font-display text-xl font-semibold">{title}</h2>
      {description && <p className="mt-1 text-sm leading-6 text-muted-foreground">{description}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}
function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border py-3 last:border-b-0">
      <span className="text-sm font-medium">{label}</span>
      <span className="flex flex-wrap gap-1" role="group" aria-label={label}>
        {options.map((option) => (
          <Button key={option.value} type="button" size="sm" variant={value === option.value ? "default" : "outline"} className="min-h-11" aria-pressed={value === option.value} onClick={() => onChange(option.value)}>{option.label}</Button>
        ))}
      </span>
    </div>
  );
}
function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border py-3 last:border-b-0">
      <span className="text-sm font-medium">{label}</span>
      <Button type="button" size="sm" variant={checked ? "default" : "outline"} className="min-h-11" aria-pressed={checked} onClick={() => onChange(!checked)}>{checked ? "On" : "Off"}</Button>
    </div>
  );
}

export function AppearanceSection() {
  const [, force] = useState(0);
  const refresh = () => force((n) => n + 1);
  return (
    <Section title="Accessibility & personalization" description="Saved on this device and applied immediately.">
      <Choice label="Contrast" value={getContrast()} options={[{ value: "normal", label: "Normal" }, { value: "high", label: "High" }]} onChange={(v) => { setContrast(v); refresh(); }} />
      <Choice label="Text size" value={getTextSize()} options={[{ value: "s", label: "S" }, { value: "m", label: "M" }, { value: "l", label: "L" }]} onChange={(v) => { setTextSize(v); refresh(); }} />
      <Choice label="Accent color" value={getAccent()} options={[{ value: "green", label: "Green" }, { value: "clay", label: "Clay" }, { value: "ink", label: "Ink" }]} onChange={(v) => { setAccent(v); refresh(); }} />
      <Choice label="Language (navigation)" value={getLanguage()} options={[{ value: "en", label: "English" }, { value: "pl", label: "Polski" }]} onChange={(v) => { setLanguage(v); refresh(); }} />
      <Choice label="Post time" value={getTimeFormat()} options={[{ value: "relative", label: "Relative" }, { value: "absolute", label: "Absolute" }]} onChange={(v) => { setTimeFormat(v); refresh(); }} />
      <Toggle label="Reduce animations" checked={getReduceMotion()} onChange={(v) => { setReduceMotion(v); refresh(); }} />
      <Toggle label="Notification sound" checked={getSoundNotifications()} onChange={(v) => { setSoundNotifications(v); refresh(); }} />
    </Section>
  );
}

export function ProfileExtrasSection({ user }: { user: any }) {
  const queryClient = useQueryClient();
  const profileQuery = useQuery(trpc.user.profile.queryOptions({ userId: user.id }));
  const profile = profileQuery.data as Profile | undefined;
  const [bannerStyle, setBannerStyle] = useState("green");
  const [statusText, setStatusText] = useState("");
  const [links, setLinks] = useState<Array<{ label: string; url: string }>>([{ label: "", url: "" }]);
  const [birthdayDay, setBirthdayDay] = useState("");
  const [birthdayMonth, setBirthdayMonth] = useState("");
  const [showBirthday, setShowBirthday] = useState(false);
  const [isPrivate, setIsPrivate] = useState(false);
  useEffect(() => {
    if (!profile) return;
    setBannerStyle(profile.bannerStyle ?? "green");
    setStatusText(profile.statusText ?? "");
    setLinks(profile.profileLinks?.length ? profile.profileLinks : [{ label: "", url: "" }]);
    setBirthdayDay(profile.birthdayDay ? String(profile.birthdayDay) : "");
    setBirthdayMonth(profile.birthdayMonth ? String(profile.birthdayMonth) : "");
    setShowBirthday(Boolean(profile.showBirthday));
    setIsPrivate(Boolean(profile.isPrivate));
  }, [profile?.id]);
  const save = useMutation(trpc.user.updateProfile.mutationOptions({
    onSuccess: async () => { toast.success("Profile extras saved"); await queryClient.invalidateQueries(); },
    onError: (e) => toast.error(e.message),
  }));
  const preview: Profile | null = profile ? { ...profile, bannerStyle, statusText: statusText || null, profileLinks: links.filter((l) => l.label && l.url), isPrivate, birthday: showBirthday && birthdayDay && birthdayMonth ? { day: Number(birthdayDay), month: Number(birthdayMonth) } : null } : null;
  return (
    <Section title="Profile extras" description="Banner, status, up to three links, birthday, and private account. The preview updates as you type.">
      <div className="space-y-4">
        <div>
          <span className="text-sm font-medium">Banner</span>
          <div className="mt-2 grid grid-cols-3 gap-2" role="group" aria-label="Banner style">
            {Object.entries(BANNER_STYLES).map(([key, cls]) => (
              <button key={key} type="button" aria-pressed={bannerStyle === key} aria-label={`Banner ${key}`} onClick={() => setBannerStyle(key)} className={`h-11 cursor-pointer rounded-control border ${cls} ${bannerStyle === key ? "border-primary ring-2 ring-ring" : "border-border"}`} />
            ))}
          </div>
        </div>
        <label className="block text-sm font-medium">Status text
          <input value={statusText} maxLength={80} onChange={(e) => setStatusText(e.target.value)} placeholder="Reading, building, away..." className="mt-1 min-h-11 w-full rounded-control border border-control-border bg-background px-3 text-base" /></label>
        <fieldset><legend className="text-sm font-medium">Profile links (up to 3)</legend>
          <div className="mt-2 space-y-2">
            {links.map((link, index) => (
              <div key={index} className="grid gap-2 sm:grid-cols-[1fr_2fr]">
                <input aria-label={`Link ${index + 1} label`} value={link.label} maxLength={30} placeholder="Label" onChange={(e) => setLinks(links.map((l, i) => i === index ? { ...l, label: e.target.value } : l))} className="min-h-11 rounded-control border border-control-border bg-background px-3 text-base" />
                <input aria-label={`Link ${index + 1} URL`} value={link.url} placeholder="https://example.com" onChange={(e) => setLinks(links.map((l, i) => i === index ? { ...l, url: e.target.value } : l))} className="min-h-11 rounded-control border border-control-border bg-background px-3 text-base" />
              </div>
            ))}
            {links.length < 3 && <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => setLinks([...links, { label: "", url: "" }])}>Add link</Button>}
          </div></fieldset>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-sm font-medium">Birthday day<input type="number" min={1} max={31} value={birthdayDay} onChange={(e) => setBirthdayDay(e.target.value)} className="mt-1 min-h-11 w-full rounded-control border border-control-border bg-background px-3 text-base" /></label>
          <label className="text-sm font-medium">Birthday month<input type="number" min={1} max={12} value={birthdayMonth} onChange={(e) => setBirthdayMonth(e.target.value)} className="mt-1 min-h-11 w-full rounded-control border border-control-border bg-background px-3 text-base" /></label>
          <div className="flex items-end"><Toggle label="Show birthday" checked={showBirthday} onChange={setShowBirthday} /></div>
        </div>
        <Toggle label="Private account (follow requests)" checked={isPrivate} onChange={setIsPrivate} />
        <Button type="button" className="min-h-11" disabled={save.isPending} onClick={() => save.mutate({
          bannerStyle, statusText: statusText.trim() || null,
          profileLinks: links.filter((l) => l.label.trim() && l.url.trim()),
          birthdayDay: birthdayDay ? Number(birthdayDay) : null,
          birthdayMonth: birthdayMonth ? Number(birthdayMonth) : null,
          showBirthday, isPrivate,
        })}>{save.isPending ? "Saving..." : "Save profile extras"}</Button>
        {preview && <div><h3 className="mb-2 text-sm font-semibold text-muted-foreground">Live preview</h3><ProfileHeader profile={preview} showProfileLink={false} /></div>}
      </div>
    </Section>
  );
}

export function SafetySection() {
  const queryClient = useQueryClient();
  const state = useQuery(trpc.safety.state.queryOptions());
  const [words, setWords] = useState("");
  useEffect(() => { if (state.data) setWords(state.data.mutedWords.join(", ")); }, [state.data?.mutedWords.join(",")]);
  const invalidate = async () => { await queryClient.invalidateQueries(); };
  const saveWords = useMutation(trpc.safety.setMutedWords.mutationOptions({ onSuccess: async () => { toast.success("Muted words saved"); await invalidate(); }, onError: (e) => toast.error(e.message) }));
  const respond = useMutation(trpc.safety.respondFollowRequest.mutationOptions({ onSuccess: async (r) => { toast.success(r.accepted ? "Follow request accepted" : "Follow request rejected"); await invalidate(); }, onError: (e) => toast.error(e.message) }));
  const unmute = useMutation(trpc.safety.toggleMute.mutationOptions({ onSuccess: invalidate, onError: (e) => toast.error(e.message) }));
  const unblock = useMutation(trpc.safety.toggleBlock.mutationOptions({ onSuccess: invalidate, onError: (e) => toast.error(e.message) }));
  return (
    <Section title="Safety & privacy" description="Muted and blocked people, muted words, and follow requests. Reports are stored for review; there is no admin panel yet.">
      {state.isPending ? <p role="status" className="text-sm text-muted-foreground">Loading safety settings...</p> : state.isError ? <p role="alert" className="text-sm text-destructive">Could not load safety settings.</p> : (
        <div className="space-y-6">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-semibold"><Shield className="size-4 text-primary" aria-hidden="true" /> Follow requests</h3>
            {!state.data.followRequests.length ? <p className="mt-2 text-sm text-muted-foreground">No pending requests.</p> : (
              <ul className="mt-2 divide-y divide-border">{state.data.followRequests.map((person: any) => (
                <li key={person.id} className="flex flex-wrap items-center gap-2 py-2"><span className="min-w-0 flex-1 text-sm"><span className="font-semibold">{person.name}</span>{person.username && <span className="text-muted-foreground"> @{person.username}</span>}</span>
                  <Button type="button" size="sm" className="min-h-11" disabled={respond.isPending} onClick={() => respond.mutate({ userId: person.id, accept: true })}>Accept</Button>
                  <Button type="button" size="sm" variant="outline" className="min-h-11" disabled={respond.isPending} onClick={() => respond.mutate({ userId: person.id, accept: false })}>Reject</Button></li>
              ))}</ul>)}
          </div>
          <form onSubmit={(e) => { e.preventDefault(); saveWords.mutate({ words: words.split(",").map((w) => w.trim()).filter(Boolean) }); }}>
            <label className="block text-sm font-medium">Muted words (comma separated)
              <input value={words} onChange={(e) => setWords(e.target.value)} placeholder="spam, spoilers" className="mt-1 min-h-11 w-full rounded-control border border-control-border bg-background px-3 text-base" /></label>
            <Button type="submit" size="sm" className="mt-2 min-h-11" disabled={saveWords.isPending}>Save muted words</Button>
          </form>
          <div className="grid gap-6 sm:grid-cols-2">
            <div><h3 className="text-sm font-semibold">Muted people</h3>
              {!state.data.muted.length ? <p className="mt-2 text-sm text-muted-foreground">Nobody muted.</p> : <ul className="mt-2 space-y-1">{state.data.muted.map((person: any) => <li key={person.id} className="flex items-center gap-2 text-sm"><span className="min-w-0 flex-1 truncate">{person.name}</span><Button type="button" size="sm" variant="outline" className="min-h-11" disabled={unmute.isPending} onClick={() => unmute.mutate({ userId: person.id })}>Unmute</Button></li>)}</ul>}</div>
            <div><h3 className="text-sm font-semibold">Blocked people</h3>
              {!state.data.blocked.length ? <p className="mt-2 text-sm text-muted-foreground">Nobody blocked.</p> : <ul className="mt-2 space-y-1">{state.data.blocked.map((person: any) => <li key={person.id} className="flex items-center gap-2 text-sm"><span className="min-w-0 flex-1 truncate">{person.name}</span><Button type="button" size="sm" variant="outline" className="min-h-11" disabled={unblock.isPending} onClick={() => unblock.mutate({ userId: person.id })}>Unblock</Button></li>)}</ul>}</div>
          </div>
        </div>
      )}
    </Section>
  );
}

export function AccountSection() {
  const [sessions, setSessions] = useState<any[] | null>(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const exportQuery = useQuery({ ...trpc.safety.exportData.queryOptions(), enabled: false });
  async function loadSessions() {
    setBusy(true);
    try {
      const result: any = await (authClient as any).listSessions();
      setSessions(result?.data ?? []);
    } catch { toast.error("Could not load sessions"); } finally { setBusy(false); }
  }
  async function revokeOthers() {
    setBusy(true);
    try {
      const result: any = await (authClient as any).revokeOtherSessions();
      if (result?.error) throw new Error(result.error.message ?? "Failed");
      toast.success("Other sessions signed out");
      await loadSessions();
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not sign out other sessions"); } finally { setBusy(false); }
  }
  async function changePassword(event: React.FormEvent) {
    event.preventDefault(); setBusy(true);
    try {
      const result: any = await (authClient as any).changePassword({ currentPassword, newPassword, revokeOtherSessions: true });
      if (result?.error) throw new Error(result.error.message ?? "Failed");
      toast.success("Password changed");
      setCurrentPassword(""); setNewPassword("");
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not change password"); } finally { setBusy(false); }
  }
  async function downloadExport() {
    const result = await exportQuery.refetch();
    if (!result.data) { toast.error("Could not export your data"); return; }
    const blob = new Blob([JSON.stringify(result.data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = "incommon-my-data.json"; a.click();
    URL.revokeObjectURL(url);
    toast.success("Your data export downloaded");
  }
  return (
    <Section title="Account" description="Active sessions, password, and a JSON export of your data.">
      <div className="space-y-6">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold"><MonitorSmartphone className="size-4 text-primary" aria-hidden="true" /> Active sessions</h3>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" className="min-h-11" disabled={busy} onClick={() => void loadSessions()}>Show sessions</Button>
            <Button type="button" size="sm" variant="outline" className="min-h-11" disabled={busy} onClick={() => void revokeOthers()}>Sign out other sessions</Button>
          </div>
          {sessions && (sessions.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">No sessions returned.</p> : (
            <ul className="mt-2 divide-y divide-border">{sessions.map((session: any) => (
              <li key={session.id ?? session.token} className="py-2 text-sm"><span className="font-medium">{session.userAgent || "Unknown device"}</span><span className="block text-muted-foreground">{session.ipAddress || "Unknown IP"} · expires {session.expiresAt ? new Date(session.expiresAt).toLocaleString("en-GB") : "unknown"}</span></li>
            ))}</ul>))}
        </div>
        <form onSubmit={(e) => void changePassword(e)} className="space-y-3">
          <h3 className="flex items-center gap-2 text-sm font-semibold"><KeyRound className="size-4 text-primary" aria-hidden="true" /> Change password</h3>
          <label className="block text-sm font-medium">Current password<input type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} className="mt-1 min-h-11 w-full rounded-control border border-control-border bg-background px-3 text-base" /></label>
          <label className="block text-sm font-medium">New password<input type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className="mt-1 min-h-11 w-full rounded-control border border-control-border bg-background px-3 text-base" /></label>
          <Button type="submit" size="sm" className="min-h-11" disabled={busy || !currentPassword || newPassword.length < 8}>Change password</Button>
        </form>
        <div>
          <h3 className="text-sm font-semibold">Export my data</h3>
          <p className="mt-1 text-sm text-muted-foreground">Profile, posts, bookmarks, follows, likes, and notifications as JSON.</p>
          <Button type="button" size="sm" variant="outline" className="mt-2 min-h-11" disabled={exportQuery.isFetching} onClick={() => void downloadExport()}><Download className="size-4" aria-hidden="true" /> {exportQuery.isFetching ? "Preparing..." : "Download JSON export"}</Button>
        </div>
      </div>
    </Section>
  );
}

export function AuthorStatsSection() {
  const stats = useQuery(trpc.safety.authorStats.queryOptions());
  const max = Math.max(1, ...(stats.data ?? []).flatMap((d) => [d.posts, d.likes, d.followers]));
  return (
    <Section title="Your last 14 days" description="Posts you wrote, likes you received, and new followers per day.">
      {stats.isPending ? <p role="status" className="text-sm text-muted-foreground">Loading stats...</p>
      : stats.isError ? <p role="alert" className="text-sm text-destructive">Could not load stats.</p>
      : <>
        <div className="flex h-36 items-end gap-1" role="img" aria-label={`Bar chart of activity for the last 14 days. Totals: ${stats.data.reduce((s, d) => s + d.posts, 0)} posts, ${stats.data.reduce((s, d) => s + d.likes, 0)} likes, ${stats.data.reduce((s, d) => s + d.followers, 0)} new followers.`}>
          {stats.data.map((day) => (
            <div key={day.date} className="flex min-w-0 flex-1 items-end justify-center gap-px" title={`${day.date}: ${day.posts} posts, ${day.likes} likes, ${day.followers} followers`}>
              <span className="w-1/3 bg-primary" style={{ height: `${Math.max(3, (day.posts / max) * 100)}%` }} />
              <span className="w-1/3 bg-[#9A3B1E]" style={{ height: `${Math.max(3, (day.likes / max) * 100)}%` }} />
              <span className="w-1/3 bg-muted-foreground" style={{ height: `${Math.max(3, (day.followers / max) * 100)}%` }} />
            </div>
          ))}
        </div>
        <p className="mt-2 flex flex-wrap gap-4 text-xs text-muted-foreground"><span><span className="mr-1 inline-block size-2.5 bg-primary" />Posts</span><span><span className="mr-1 inline-block size-2.5 bg-[#9A3B1E]" />Likes</span><span><span className="mr-1 inline-block size-2.5 bg-muted-foreground" />New followers</span></p>
        <ul className="sr-only">{stats.data.map((day) => <li key={day.date}>{day.date}: {day.posts} posts, {day.likes} likes, {day.followers} followers</li>)}</ul>
      </>}
    </Section>
  );
}
