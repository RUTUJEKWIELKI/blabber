import { ArrowRight, Check, KeyRound, List, Monitor, ShieldAlert, UsersRound } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@blabber/ui/components/button";
import { NativeHistoryArchiveEntry } from "./native-history-archive-entry";
import { ConfirmAccountAction } from "@/components/account/confirm-account-action";
import { nativeDmAccountCopy } from "@/lib/i18n/native-dm-account";
import { nativeRequiredCopy } from "@/lib/i18n/native-required";
import { nativeDeviceWorkspaceCopy } from "@/lib/i18n/native-device-workspace";
import { secureInboxCopy } from "@/lib/i18n/secure-inbox";
import { nativePolicyIntroCopy } from "@/lib/i18n/native-policy-intro";
import { workspaceAction, workspaceCard } from "./native-workspace-frame";
import { nativeDeviceCopy } from "@/lib/i18n/native-device";
import { NativeOwnFingerprint } from "./native-own-fingerprint";
import { nativeProductionDmEnabled } from "@/lib/e2ee/native-dm-config";
import { nativeDmCopy } from "@/lib/i18n/native-dm";
import { useI18n } from "@/lib/i18n";
import type { NativeLocalDevice } from "@/lib/e2ee/native-dm-device.mjs";
import {
  forgetNativeBrowserDevice,
  getNativeDeviceInventory,
  inspectNativeLocalDevice,
  revokeNativeDevice,
  setupOrCheckNativeDevice,
  type RegisteredNativeDevice,
} from "@/lib/e2ee/native-device-management";

function deviceFeedback(error: unknown): "retry" | "cancelled" | "busyTab" {
  const reason = error instanceof Error ? error.message : "";
  if (reason === "NATIVE_DEVICE_STEP_UP_CANCELLED") return "cancelled";
  if (reason === "NATIVE_DEVICE_OTHER_TAB") return "busyTab";
  return "retry";
}

export function NativeDevicePanel({ ownerId }: { ownerId: string }) {
  const { language, t } = useI18n();
  const copy = nativeDeviceCopy(language);
  const dm = nativeDmCopy(language);
  const guide = nativeDeviceWorkspaceCopy(language);
  const production=nativeProductionDmEnabled(), account=nativeDmAccountCopy(language);
  const [local, setLocal] = useState<NativeLocalDevice | null | undefined>(undefined);
  const [devices, setDevices] = useState<RegisteredNativeDevice[] | null>(null);
  // A list reload can observe a different browser identity than the one the
  // proof was made with. Never carry its public code or checked state across.
  const [proof, setProof] = useState<{ deviceId: string; fingerprint: string } | null>(null);
  const fingerprint = proof && proof.deviceId === local?.deviceId && local.state === "ready" ? proof.fingerprint : null;
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<"retry" | "cancelled" | "busyTab" | null>(null);
  const alive = useRef(true), working = useRef(false), interaction = useRef(0);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  useEffect(() => {
    let mounted = true;
    const revision = interaction.current;
    void inspectNativeLocalDevice(ownerId).then(value => {
      if (mounted && interaction.current === revision) setLocal(value);
    }, (error: unknown) => { if (mounted && interaction.current === revision) setFailed(deviceFeedback(error)); });
    return () => { mounted = false; };
  }, [ownerId]);
  async function load() {
    const inventory = await getNativeDeviceInventory(ownerId);
    if (!alive.current) return;
    setDevices(inventory.devices); setLocal(inventory.local);
    const activeId = inventory.local?.state === "ready" && inventory.devices.some(device =>
      device.id === inventory.local?.deviceId && device.revokedAt === null) ? inventory.local.deviceId : null;
    setProof(previous => previous?.deviceId === activeId ? previous : null);
  }
  async function run(action: "inspect" | "load" | "enroll" | "check" | "revoke" | "forget", deviceId?: string) {
    if (working.current) return;
    interaction.current++;
    working.current = true;
    setBusy(true); setFailed(null);
    try {
      if (action === "inspect") {
        const value = await inspectNativeLocalDevice(ownerId);
        if (alive.current) setLocal(value);
      } else if (action === "load") await load();
      else if (action === "enroll" || action === "check") {
        const checked = await setupOrCheckNativeDevice(ownerId, action);
        if (alive.current) { setLocal({ deviceId: checked.deviceId, state: "ready" }); setProof(checked); setDevices(null); }
      } else if (action === "revoke" && deviceId) {
        await revokeNativeDevice(ownerId, deviceId);
        if (alive.current) { setDevices(null); if (deviceId === local?.deviceId) setProof(null); }
        await load();
      } else if (action === "forget" && deviceId) {
        await forgetNativeBrowserDevice(ownerId, deviceId);
        if (alive.current) { setLocal(null); setProof(null); }
      }
    } catch (error) {
      if (alive.current) {
        setFailed(deviceFeedback(error)); setDevices(null); setProof(null);
        // Enrollment can have failed after persisting a pending local record.
        try { const current = await inspectNativeLocalDevice(ownerId); if (alive.current) setLocal(current); }
        catch { if (alive.current) setLocal(undefined); }
      }
    } finally { working.current = false; if (alive.current) setBusy(false); }
  }
  const current = devices?.find(device => device.id === local?.deviceId);
  const canForget = !!local && devices !== null && (!current || current.revokedAt !== null);
  const dates = new Intl.DateTimeFormat(language, { dateStyle: "medium", timeStyle: "short" });
  const retired = !!local && devices !== null && (!current || current.revokedAt !== null);
  const localReady = local?.state === "ready" && !retired;
  const checked = !!fingerprint && localReady;
  const label = production ? local === null ? account.setup : account.manage : copy.thisBrowser;
  const intro = nativePolicyIntroCopy(language);
  const control = "min-h-11 max-w-full whitespace-normal text-start";
  return <section className="grid items-start gap-4 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]" aria-busy={busy}>
    <section aria-labelledby="device-key-step" className={workspaceCard}>
      <header className="flex items-start gap-3">
        <b aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-sm text-primary-text">{production ? "01" : <KeyRound className="size-4"/>}</b>
        <section className="min-w-0">
          {production && <p className="text-xs font-medium text-muted-foreground">{copy.thisBrowser}</p>}
          <h2 id="device-key-step" className="text-lg font-semibold tracking-tight">{label}</h2>
        </section>
      </header>
      {busy && <p role="status" className="text-sm text-muted-foreground">{t("common.loading")}</p>}
      {failed && <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-foreground">
        {failed === "cancelled" ? secureInboxCopy(language).cancelled : failed === "busyTab" ? secureInboxCopy(language).busyDevice : secureInboxCopy(language).failed}
      </p>}
      {local === undefined ? !failed && <p role="status" className="text-sm text-muted-foreground">{t("common.loading")}</p>
        : local ? <>
          {(retired || current || local.state === "pending") && !checked && <p className="text-sm text-muted-foreground">{retired ? copy.revoked : local.state === "pending" ? copy.incomplete : copy.registered}</p>}
          {local.state === "pending" && !devices && <a className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-primary-text underline" href="#device-inventory-title">{copy.load}<ArrowRight className="size-4 rtl:rotate-180" aria-hidden="true"/></a>}
          {production ? <details className="max-w-full">
            <summary className="min-h-11 cursor-pointer content-center rounded-lg text-sm text-muted-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring">{account.details}</summary>
            <code dir="ltr" className="block break-all rounded-lg bg-muted p-2 text-sm">{local.deviceId}</code>
          </details> : <code dir="ltr" className="block break-all text-sm">{local.deviceId}</code>}
        </> : <p className="text-sm text-muted-foreground">{copy.noLocal}</p>}
      {checked && <p role="status" className="flex items-center gap-2 rounded-xl bg-primary/10 px-3 py-2 text-sm font-medium text-primary-text"><Check className="size-4 shrink-0" aria-hidden="true"/>{guide.ready}</p>}
      {fingerprint && (production ? <NativeOwnFingerprint ownerId={ownerId} fingerprint={fingerprint} publicCodeHint={guide.share} explainExchange/> : <section className="space-y-1"><label htmlFor="native-device-fingerprint" className="text-sm font-semibold">{dm.fingerprint}</label><input id="native-device-fingerprint" readOnly dir="ltr" value={fingerprint} className="min-h-11 w-full rounded-lg border border-border bg-muted px-2 font-mono text-sm"/></section>)}
      <footer className="flex flex-wrap gap-2">
        {local === undefined && failed && <Button type="button" className={control} variant="outline" disabled={busy} onClick={() => void run("inspect")}>{t("common.tryAgain")}</Button>}
        {local === null && <Button type="button" className={control} disabled={busy} onClick={() => void run("enroll")}><KeyRound aria-hidden="true" className="size-4 shrink-0"/>{production ? account.setup : dm.setup}</Button>}
        {localReady && <Button type="button" variant={checked ? "outline" : "default"} className={control} disabled={busy} onClick={() => void run("check")}>{dm.refresh}</Button>}
      </footer>
      {canForget && <ConfirmAccountAction key={local!.deviceId} label={copy.forget} question={copy.forgetWarning} disabled={busy} onConfirm={() => void run("forget", local!.deviceId)}/>}
    </section>
    {production && <aside aria-labelledby="device-access-note" className={workspaceCard + " bg-muted/40"}>
      <ShieldAlert className="size-5 text-muted-foreground" aria-hidden="true"/>
      <h2 id="device-access-note" className="font-semibold">{guide.protect}</h2>
      <p className="text-sm leading-relaxed text-muted-foreground">{guide.loss}</p>
      <details>
        <summary className="min-h-11 cursor-pointer content-center rounded-lg text-sm font-medium text-primary-text focus-visible:outline-2 focus-visible:outline-ring">{account.details}</summary>
        <p className="text-sm leading-relaxed text-muted-foreground">{intro.backupUnavailable}</p>
      </details>
    </aside>}
    {production && <section aria-labelledby="device-contact-step" className={workspaceCard}>
      <header className="flex items-center gap-3"><b aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-sm text-primary-text">02</b><h2 id="device-contact-step" className="text-lg font-semibold tracking-tight">{guide.contact}</h2></header>
      <p className="text-sm leading-relaxed text-muted-foreground">{guide.compare}</p>
      {checked && <a href="/messages" className={workspaceAction}><UsersRound className="size-4 shrink-0" aria-hidden="true"/>{t("chat.backToList")}<ArrowRight className="size-4 shrink-0 rtl:rotate-180" aria-hidden="true"/></a>}
    </section>}
    <section className={workspaceCard + (!production ? " md:col-span-2" : "")} aria-labelledby="device-inventory-title">
      <header className="flex items-center gap-2"><Monitor className="size-4 shrink-0 text-muted-foreground" aria-hidden="true"/>
        <h2 id="device-inventory-title" tabIndex={-1} className="font-semibold">{production ? nativeRequiredCopy(language).deviceTitle : copy.title}</h2>
      </header>
      <Button type="button" variant="outline" className={control} disabled={busy} onClick={() => void run("load")}><List className="size-4 shrink-0" aria-hidden="true"/>{copy.load}</Button>
      {devices !== null && (devices.length === 0 ? <p role="status" className="text-sm text-muted-foreground">{copy.empty}</p> :
        <ul className="divide-y divide-border" aria-labelledby="device-inventory-title">
          {devices.map(device => <li key={device.id} className="space-y-2 py-3">
            <p className="min-w-0 leading-snug">{device.id === local?.deviceId && <strong className="block text-sm">{copy.thisBrowser}</strong>}<code dir="ltr" className="break-all text-xs text-muted-foreground">{device.id}</code></p>
            <p className="text-xs text-muted-foreground">{device.revokedAt !== null ? copy.revoked : copy.registered} · <time dateTime={device.revokedAt ?? device.createdAt}>{dates.format(new Date(device.revokedAt ?? device.createdAt))}</time></p>
            {device.revokedAt === null && <ConfirmAccountAction key={device.id} label={copy.revoke} question={copy.revokeWarning} disabled={busy} onConfirm={() => void run("revoke", device.id)}/>}
          </li>)}
        </ul>)}
    </section>
    <NativeHistoryArchiveEntry ownerId={ownerId} anchorId="native-history-archive" initiallyOpen={typeof location !== "undefined" && location.hash === "#native-history-archive"}/>
  </section>;
}
