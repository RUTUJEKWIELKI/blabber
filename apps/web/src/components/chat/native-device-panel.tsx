import { useEffect, useRef, useState } from "react";
import { Button } from "@blabber/ui/components/button";
import { NativeHistoryArchiveEntry } from "./native-history-archive-entry";
import { ConfirmAccountAction } from "@/components/account/confirm-account-action";
import { nativeDmAccountCopy } from "@/lib/i18n/native-dm-account";
import { nativeRequiredCopy } from "@/lib/i18n/native-required";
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

export function NativeDevicePanel({ ownerId }: { ownerId: string }) {
  const { language, t } = useI18n();
  const copy = nativeDeviceCopy(language);
  const dm = nativeDmCopy(language);
  const production=nativeProductionDmEnabled(), account=nativeDmAccountCopy(language);
  const [local, setLocal] = useState<NativeLocalDevice | null | undefined>(undefined);
  const [devices, setDevices] = useState<RegisteredNativeDevice[] | null>(null);
  const [fingerprint, setFingerprint] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const alive = useRef(true), working = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  useEffect(() => {
    let mounted = true;
    void inspectNativeLocalDevice(ownerId).then(value => {
      if (mounted && !working.current) setLocal(value);
    }, () => { if (mounted && !working.current) setFailed(true); });
    return () => { mounted = false; };
  }, [ownerId]);
  async function load() {
    const inventory = await getNativeDeviceInventory(ownerId);
    if (!alive.current) return;
    setDevices(inventory.devices); setLocal(inventory.local);
    if (!inventory.local || inventory.devices.some(device => device.id === inventory.local?.deviceId && device.revokedAt !== null)) setFingerprint(null);
  }
  async function run(action: "load" | "enroll" | "check" | "revoke" | "forget", deviceId?: string) {
    if (working.current) return;
    working.current = true;
    setBusy(true); setFailed(false);
    try {
      if (action === "load") await load();
      else if (action === "enroll" || action === "check") {
        const checked = await setupOrCheckNativeDevice(ownerId, action);
        if (alive.current) { setLocal({ deviceId: checked.deviceId, state: "ready" }); setFingerprint(checked.fingerprint); setDevices(null); }
      } else if (action === "revoke" && deviceId) {
        await revokeNativeDevice(ownerId, deviceId);
        if (alive.current) { setDevices(null); if (deviceId === local?.deviceId) setFingerprint(null); }
        await load();
      } else if (action === "forget" && deviceId) {
        await forgetNativeBrowserDevice(ownerId, deviceId);
        if (alive.current) { setLocal(null); setFingerprint(null); }
      }
    } catch {
      if (alive.current) {
        setFailed(true); setDevices(null); setFingerprint(null);
        // Enrollment can have failed after persisting a pending local record.
        try { const current = await inspectNativeLocalDevice(ownerId); if (alive.current) setLocal(current); }
        catch { if (alive.current) setLocal(undefined); }
      }
    } finally { working.current = false; if (alive.current) setBusy(false); }
  }
  const current = devices?.find(device => device.id === local?.deviceId);
  const canForget = !!local && devices !== null && (!current || current.revokedAt !== null);
  const dates = new Intl.DateTimeFormat(language, { dateStyle: "medium", timeStyle: "short" });
  return <section className="space-y-5" aria-busy={busy}>
    {busy && <p role="status" className="text-sm text-muted-foreground">{t("common.loading")}</p>}
    {failed && <p role="alert" className="rounded-lg border border-destructive/40 p-3 text-sm text-destructive">{t("common.tryAgain")}</p>}
    <section className="space-y-3 rounded-xl border border-border bg-card p-4">
      <h2 className="font-semibold">{production?(local===null?account.setup:account.manage):copy.thisBrowser}</h2>
      {production&&<p className="text-sm text-muted-foreground">{copy.thisBrowser}</p>}
      {local === undefined ? <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
        : local ? <div className="min-w-0 space-y-1">{production?<details><summary className="inline-flex min-h-11 cursor-pointer items-center text-sm text-muted-foreground underline">{account.details}</summary><code dir="ltr" className="block break-all text-sm">{local.deviceId}</code></details>:<code className="break-all text-sm">{local.deviceId}</code>}{(current || local.state === "pending") && <p className="text-sm text-muted-foreground">{current?.revokedAt ? copy.revoked : local.state === "pending" ? copy.incomplete : copy.registered}</p>}</div>
        : <p className="text-sm text-muted-foreground">{copy.noLocal}</p>}
      {fingerprint && (production ? <NativeOwnFingerprint ownerId={ownerId} fingerprint={fingerprint} explainExchange/> : <div className="space-y-1"><label htmlFor="native-device-fingerprint" className="text-sm font-semibold">{dm.fingerprint}</label><input id="native-device-fingerprint" readOnly value={fingerprint} className="min-h-11 w-full rounded-lg border border-border bg-muted px-2 font-mono text-sm"/></div>)}
      <div className="flex flex-wrap gap-2">
        {local === null && <Button type="button" className="min-h-11" disabled={busy} onClick={() => void run("enroll")}>{production?account.setup:dm.setup}</Button>}
        {!!local && local.state === "ready" && !current?.revokedAt && <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={() => void run("check")}>{dm.refresh}</Button>}
        <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={() => void run("load")}>{copy.load}</Button>
      </div>
      {canForget && <ConfirmAccountAction key={local!.deviceId} label={copy.forget} question={copy.forgetWarning} disabled={busy} onConfirm={() => void run("forget", local!.deviceId)}/>}
    </section>
    {devices !== null && <section className="space-y-3 rounded-xl border border-border bg-card p-4">
      <h2 className="font-semibold">{production?nativeRequiredCopy(language).deviceTitle:copy.title}</h2>
      {devices.length === 0 && <p className="text-sm text-muted-foreground">{copy.empty}</p>}
      <ul className="divide-y divide-border">
        {devices.map(device => <li key={device.id} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1"><code className="break-all text-sm">{device.id}</code>{device.id === local?.deviceId && <span className="ms-2 text-xs text-muted-foreground">{copy.thisBrowser}</span>}<p className="text-sm text-muted-foreground">{device.revokedAt !== null ? copy.revoked : copy.registered} · <time dateTime={device.revokedAt ?? device.createdAt}>{dates.format(new Date(device.revokedAt ?? device.createdAt))}</time></p></div>
          {device.revokedAt === null && <ConfirmAccountAction key={device.id} label={copy.revoke} question={copy.revokeWarning} disabled={busy} onConfirm={() => void run("revoke", device.id)}/>}
        </li>)}
      </ul>
    </section>}
    <NativeHistoryArchiveEntry ownerId={ownerId} anchorId="native-history-archive" initiallyOpen={typeof location!=="undefined"&&location.hash==="#native-history-archive"}/>
  </section>;
}
