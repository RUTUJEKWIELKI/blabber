import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { Check, Fingerprint, LockKeyhole, Paperclip, RefreshCw, Send, ShieldCheck } from "lucide-react";
import { contactDeviceCopy } from "@/lib/i18n/native-contact-devices";
import { nativeFirstContactCopy } from "@/lib/i18n/native-first-contact";
import { conversationGuide } from "@/lib/i18n/native-conversation-guide";
import { groupFileNotice } from "@/lib/i18n/group-file-notice";
import { useQueryClient } from "@tanstack/react-query";
import { cachedViewer, subscribeViewer } from "@/lib/viewer-cache";
import { Button } from "@blabber/ui/components/button";
import { useI18n } from "@/lib/i18n";
import { nativeCutoverCopy } from "@/lib/i18n/native-cutover";
import { nativeRequiredCopy } from "@/lib/i18n/native-required";
import { nativeRequiredLegacyCopy } from "@/lib/i18n/native-required-legacy";
import {
  nativeRequiredLegacyPolicy,
  sameNativeRequiredLegacyPolicy,
} from "@/lib/e2ee/native-legacy-policy";
import { requestStepUp } from "@/lib/step-up";
import { NativeOwnFingerprint } from "./native-own-fingerprint";
import { NativeDmSetupProgress } from "./native-dm-setup-progress";
import { nativeDmOfflineCopy } from "@/lib/i18n/native-dm-offline";
import { nativeAccountKeyCopy } from "@/lib/i18n/native-account-key";
import { privateSetupCopy } from "@/lib/i18n/private-messaging-setup";
import { inspectNativeLocalDevice, readNativeRecoveryStatus } from "@/lib/e2ee/native-device-management";
import { nativeDmAccountCopy } from "@/lib/i18n/native-dm-account";
import { readProductionAdmission } from "@/lib/e2ee/native-production-admission";
import { groupReleaseCopy } from "@/lib/i18n/native-group-release";
import { nativeGroupCopy } from "@/lib/i18n/native-group";
import { nativeDmCopy, nativeDmRestartCopy } from "@/lib/i18n/native-dm";
import { nativeDeviceCopy } from "@/lib/i18n/native-device";
import { secureInboxCopy } from "@/lib/i18n/secure-inbox";
import {
  nativeDevicePath,
  nativeProductionDmEnabled,
  nativeGroupMediaEnabled, nativeGroupMediaStatusAllowed,
  nativeGroupCutoverEnabled,
} from "@/lib/e2ee/native-dm-config";
import { secureRecoveryCopy } from "@/lib/i18n/secure-recovery";
import { nativeAttachmentObjectUrl } from "@/lib/e2ee/native-attachments";
import { NATIVE_DM_MEDIA_MAX_BYTES } from "@/lib/e2ee/native-dm-media";
import { sameGeneration, type GenerationHead } from "@/lib/e2ee/native-dm-generation";
import { MAX_NATIVE_GROUP_DEVICES, MAX_WIDE_GROUP_DEVICES, capacityForSelection } from "@/lib/e2ee/native-group-generation";
import {
  NATIVE_HISTORY_MAX,
  NATIVE_HISTORY_PAGE,
} from "@/lib/e2ee/native-dm-journal";
import { useChatEvents } from "./chat-api";
import { NativeHistoryArchiveEntry } from "./native-history-archive-entry";
import {
  nativeGroup,
  type NativeGroupAction,
  type NativeGroupSnapshot,
} from "@/lib/e2ee/native-group";

const fingerprintPattern = /^[A-Za-z0-9_-]{43}$/;
// Two device PoP requests per poll; 15s minimum leaves room under the existing
// 30/minute per-account budget, including two selected devices on one account.
export const NATIVE_GROUP_POLL_MS = 15_000;
type NativeGroupPanelProps = {
  ownerId: string;
  conversationId: string;
  productionGroup?:boolean;
  participants?:{id:string;name:string;username:string|null}[];
  closedNative?: boolean;
  requiredPending?: boolean;
  requiredLegacy?: boolean;
  onNativeClosed?: () => void;
  onCutoverChanged?: () => void;
};
export function NativeGroupPanel(props: NativeGroupPanelProps) {
  const cache = useQueryClient();
  const viewer = useSyncExternalStore(subscribeViewer, () => cachedViewer(cache));
  if (viewer !== props.ownerId) return null;
  const key = JSON.stringify([props.ownerId, props.conversationId]);
  return nativeProductionDmEnabled() ? <AccountRecoveryEntrance key={key} {...props}/> : <ScopedNativeGroupPanel key={key} {...props}/>;
}

// The thread must not create device state, run MLS setup, or start polling
// while the account recovery policy or this browser's setup is unconfirmed.
function AccountRecoveryEntrance(props: NativeGroupPanelProps) {
  const { ownerId } = props;
  const { language, t } = useI18n(), cache = useQueryClient();
  const copy = privateSetupCopy(language);
  const [stage, setStage] = useState<"checking" | "ready" | "needsKey" | "unavailable">("checking");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const current = () => !controller.signal.aborted && cachedViewer(cache) === ownerId;
    void (async () => {
      try {
        const status = await readNativeRecoveryStatus(ownerId, controller.signal);
        if (!current()) return;
        // A ready legacy browser cannot bypass the newly required account key.
        if (status.required && !status.configured) { setStage("needsKey"); return; }
        if (status.required || status.configured) {
          const local = await inspectNativeLocalDevice(ownerId);
          if (!current()) return;
          if (local?.state !== "ready") { setStage("needsKey"); return; }
        }
        setStage("ready");
      } catch {
        if (current()) setStage("unavailable");
      }
    })();
    return () => controller.abort();
  }, [ownerId, attempt, cache]);
  if (stage === "ready") return <ScopedNativeGroupPanel {...props} onRecoveryRequired={() => setStage("needsKey")}/>;
  return <section className="min-w-0 space-y-3 rounded-2xl border border-border bg-card p-3 sm:p-5" aria-busy={stage === "checking"}>
    <h2 className="flex items-center gap-2 text-lg font-semibold"><LockKeyhole className="size-5 shrink-0 text-primary-text" aria-hidden="true"/>{copy.title}</h2>
    {stage === "checking" ? <p role="status" className="text-sm text-muted-foreground">{secureInboxCopy(language).checking}</p> :
      stage === "unavailable" ? <><p role="alert" className="text-sm text-muted-foreground">{secureInboxCopy(language).failed}</p>
        <a href={nativeDevicePath} className="inline-flex min-h-11 max-w-full items-center rounded-xl border border-border px-4 py-2 text-center text-sm font-semibold text-primary-text focus-visible:outline-2 focus-visible:outline-ring">{nativeDmAccountCopy(language).manage}</a></> :
        <><p className="text-sm text-muted-foreground">{copy.why}</p>
          <p className="text-sm leading-relaxed text-muted-foreground">{nativeAccountKeyCopy(language).purpose}</p>
          <a href={nativeDevicePath} className="inline-flex min-h-11 max-w-full items-center rounded-xl bg-primary px-4 py-2 text-center text-sm font-semibold text-primary-foreground focus-visible:outline-2 focus-visible:outline-ring">{nativeDmAccountCopy(language).setup}</a>
        </>}
    {stage !== "checking" && <div>
      <Button type="button" className="min-h-11" variant="outline" onClick={() => {setStage("checking"); setAttempt(n => n+1);}}>{t("common.tryAgain")}</Button>
    </div>}
  </section>;
}
function ScopedNativeGroupPanel({
  ownerId,
  conversationId,
  productionGroup = false, participants = [], closedNative = false,
  requiredPending = false,
  requiredLegacy = false,
  onNativeClosed,
  onCutoverChanged, onRecoveryRequired,
}: NativeGroupPanelProps & {onRecoveryRequired?: () => void}) {
  const cache = useQueryClient();
  const currentOwner = () => cachedViewer(cache) === ownerId;
  const approvalWindowId = useId();
  const { language, t } = useI18n();
  const group = nativeGroupCopy(language),
    dm = nativeDmCopy(language),
    restart = nativeDmRestartCopy(language),
    device = nativeDeviceCopy(language),
    inbox = secureInboxCopy(language);
  const productionDm = nativeProductionDmEnabled();
  const guide = conversationGuide(language);
  const contact = contactDeviceCopy(language);
  const tofu = nativeFirstContactCopy(language);
  const offlineCopy = nativeDmOfflineCopy(language);
  const accountCopy = nativeDmAccountCopy(language);
  const mediaBuild = nativeGroupMediaEnabled(),
    mediaCopy = secureRecoveryCopy(language);
  const requiredCopy = nativeRequiredCopy(language);
  const requiredLegacyCopy = nativeRequiredLegacyCopy(language);
  const cutoverCopy = nativeCutoverCopy(language),
    cutoverEnabled = nativeGroupCutoverEnabled();
  const fileInput = useRef<HTMLInputElement>(null),
    operationAbort = useRef<AbortController | null>(null);
  const leases = useRef(new Set<{ revoke: () => void }>());
  const [snapshot, setSnapshot] = useState<NativeGroupSnapshot | null>(null);
  const mediaEnabled=mediaBuild && !!snapshot?.locallyVerified && (!productionDm || nativeGroupMediaStatusAllowed(snapshot.status));
  const [busy, setBusy] = useState(false),
    [failed, setFailed] = useState(false);
  const [policyWaiting, setPolicyWaiting] = useState(false);
  const recoveryBlocked = useRef(false);
  const [fileChoice,setFileChoice]=useState<{file:File;head:GenerationHead}|null>(null);
  const [badSize,setBadSize]=useState(false);
  // null = eligible defaults; [] = a deliberate empty selection.
  const [selected, setSelected] = useState<string[] | null>(null);
  const [fingerprints, setFingerprints] = useState<Record<string, string>>({});
  const [restartOpen, setRestartOpen] = useState(false),
    [text, setText] = useState("");
  const [cutoverAcknowledged, setCutoverAcknowledged] = useState(false);
  const [historyLimit, setHistoryLimit] = useState(NATIVE_HISTORY_PAGE);
  const [accountDefault, setAccountDefault] = useState(false);
  const autoAttempted = useRef(new Set<string>());
  const alive = useRef(true),
    working = useRef(false);
  const lastAttempt = useRef(0),
    pollFailures = useRef(0),
    notifiedClosed = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      operationAbort.current?.abort();
      for (const lease of leases.current) lease.revoke();
      leases.current.clear();
    };
  }, [ownerId, conversationId]);
  async function run(action: NativeGroupAction) {
    if (working.current || recoveryBlocked.current || !currentOwner()) return;
    working.current = true;
    lastAttempt.current = Date.now();
    const controller = new AbortController();
    operationAbort.current = controller;
    setBusy(true);
    setFailed(false);
    const closureAttempt =
      action.kind === "approveCutover" ||
      (action.kind === "refresh" && snapshot?.cutoverPending === true);
    if (action.kind === "approveCutover") setCutoverAcknowledged(false);
    if (action.kind === "request") setText("");
    if (action.kind !== "poll" && action.kind !== "history")
      setSnapshot((previous) =>
        previous ? { ...previous, canSend: false, messages: [] } : previous,
      );
    try {
      const policy = nativeRequiredLegacyPolicy(
        snapshot?.status.nativeRequiredLegacyArchive ?? null,
      );
      const scopedAction: NativeGroupAction = {
        ...action,
        ...(requiredPending ? { requireNativeRequired: true as const } : {}),
        ...(requiredLegacy || policy || policyWaiting
          ? { requireNativeRequiredLegacy: true as const }
          : {}),
        ...(policy &&
        [
          "request",
          "consent",
          "send",
          "sendAttachment",
          "downloadAttachment",
          "history",
        ].includes(action.kind)
          ? { expectedNativeRequiredLegacyPolicy: policy }
          : {}),
        ...(action.historyLimit === undefined &&
        historyLimit > NATIVE_HISTORY_PAGE
          ? { historyLimit }
          : {}),
        ...(action.kind === "sendAttachment" ||
        action.kind === "downloadAttachment"
          ? { signal: controller.signal }
          : {}),
      };
      const result = await nativeGroup(ownerId, conversationId, scopedAction);
      if (!alive.current || controller.signal.aborted || !currentOwner()) return;
      const { download, ...next } = result;
      if (
        ((closedNative || requiredPending || requiredLegacy) &&
          !next.status.plaintextWritesClosed) ||
        (requiredPending && !next.status.nativeRequired) ||
        (requiredLegacy && !next.status.nativeRequiredLegacy)
      ) {
        setFailed(true);
        setSnapshot({
          ...next,
          canSend: false,
          messages: [],
          transitionBlocked: true,
          restartAllowed: false,
        });
        return;
      }
      if (download) {
        const lease = nativeAttachmentObjectUrl(download.blob);
        leases.current.add(lease);
        const anchor = document.createElement("a");
        anchor.href = lease.url;
        anchor.download = download.name;
        anchor.relList.add("noopener", "noreferrer");
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => {
          lease.revoke();
          leases.current.delete(lease);
        }, 1000);
      }
      if (
        action.kind === "poll" &&
        next.cutoverPending &&
        snapshot?.cutoverNeedsStepUp
      )
        next.cutoverNeedsStepUp = true;
      if (action.kind === "poll" && next.transitionPending && snapshot?.requestNeedsStepUp)
        next.requestNeedsStepUp = true;
      setPolicyWaiting(false);
      setSnapshot(next);
      if (next.locallyBlocked)
        pollFailures.current = Math.min(2, pollFailures.current + 1);
      else pollFailures.current = 0;
      if (next.status.plaintextWritesClosed) {
        setCutoverAcknowledged(false);
        if (
          !closedNative &&
          !requiredPending &&
          !requiredLegacy &&
          !notifiedClosed.current
        ) {
          notifiedClosed.current = true;
          onNativeClosed?.();
        }
      }
      const changed =
        !sameGeneration(
          snapshot?.status.restartFrom ?? null,
          next.status.restartFrom ?? null,
        ) ||
        !sameNativeRequiredLegacyPolicy(
          nativeRequiredLegacyPolicy(
            snapshot?.status.nativeRequiredLegacyArchive ?? null,
          ),
          nativeRequiredLegacyPolicy(
            next.status.nativeRequiredLegacyArchive ?? null,
          ),
        );
      if (next.recoveredPending || action.kind === "send" || changed)
        setText("");
      if (changed || action.kind === "request") {
        setSelected(null);
        setRestartOpen(false);
        setHistoryLimit(NATIVE_HISTORY_PAGE);
        setCutoverAcknowledged(false);
      }
      if (changed || action.kind === "request" || action.kind === "consent")
        setFingerprints({});
    } catch (error) {
      if (alive.current && !controller.signal.aborted && currentOwner()) {
        // Policy may turn ON after the initial read. Drop the panel before
        // another interval or automatic setup can run; never replay a write.
        if (onRecoveryRequired && error instanceof Error && ["NATIVE_ACCOUNT_RECOVERY_REQUIRED","NATIVE_RECOVERY_REQUIRED"].includes(error.message)) {
          recoveryBlocked.current = true;
          setSnapshot(null); setText("");
          onRecoveryRequired();
          return;
        }
        setFailed(true);
        pollFailures.current = Math.min(2, pollFailures.current + 1);
        if (
          error instanceof Error &&
          error.message === "NATIVE_REQUIRED_POLICY_PENDING"
        ) {
          setPolicyWaiting(true);
          setFailed(false);
          setSnapshot((previous) =>
            previous
              ? {
                  ...previous,
                  canSend: false,
                  locallyVerified: false,
                  messages: [],
                  restartAllowed: false,
                }
              : previous,
          );
          setRestartOpen(false);
          setSelected(null);
          setFingerprints({});
          setText("");
          setCutoverAcknowledged(false);
        }
        if (action.kind === "poll" || action.kind === "history")
          setSnapshot((previous) =>
            previous ? { ...previous, canSend: false, messages: [] } : previous,
          );
        if (
          error instanceof Error &&
          /CUTOVER_(?:QUARANTINED|LEDGER_INVALID)|GENERATION_(?:TRANSITION_QUARANTINED|LEDGER_MISSING|LEDGER_INVALID)/.test(
            error.message,
          )
        ) {
          setSnapshot((previous) =>
            previous
              ? {
                  ...previous,
                  canSend: false,
                  messages: [],
                  transitionPending: false,
                  transitionBlocked: true,
                  restartAllowed: false,
                }
              : previous,
          );
          setRestartOpen(false);
          setText("");
          setFingerprints({});
          setCutoverAcknowledged(false);
        }
      }
    } finally {
      working.current = false;
      if (operationAbort.current === controller) operationAbort.current = null;
      if (alive.current && !controller.signal.aborted && currentOwner()) {
        setBusy(false);
        if (closureAttempt) onCutoverChanged?.();
      }
    }
  }
  const runRef = useRef(run);
  runRef.current = run;
  const stateRef = useRef(snapshot);
  stateRef.current = snapshot;
  useEffect(() => {
    if (!productionDm || productionGroup || closedNative) return;
    let live = true;
    const controller = new AbortController();
    void readProductionAdmission(ownerId, conversationId, controller.signal).then(result => {
      if (live && currentOwner()) setAccountDefault(result.eligible && result.acceptingNew && result.accountWideDm === true && result.mode === "ready");
    }, () => { if (live) setAccountDefault(false); });
    return () => { live = false; controller.abort(); };
  }, [productionDm, productionGroup, closedNative, ownerId, conversationId]);
  useEffect(() => {
    if (!closedNative && !requiredPending && !requiredLegacy && !accountDefault && !productionGroup) return;
    const timer = setTimeout(() => void runRef.current({ kind: "poll" }), 0);
    return () => clearTimeout(timer);
  }, [closedNative, requiredPending, requiredLegacy, accountDefault, productionGroup, ownerId, conversationId]);
  const hasSnapshot = Boolean(snapshot);
  const pollHint = useRef<() => void>(() => {});
  useChatEvents((event) => {
    if (event.type === "native-mls-hint") pollHint.current();
  }, ownerId);
  useEffect(() => {
    if (!hasSnapshot) return;
    let hintTimer: ReturnType<typeof setTimeout> | null = null;
    const maybePoll = (fromHint = false) => {
      const current = stateRef.current;
      if (
        !current ||
        current.transitionBlocked ||
        working.current ||
        document.visibilityState !== "visible" ||
        navigator.onLine === false
      )
        return;
      const minimum = NATIVE_GROUP_POLL_MS * 2 ** pollFailures.current;
      const remaining = minimum - (Date.now() - lastAttempt.current);
      if (remaining > 0) {
        // Account-level SSE is only an opaque wakeup. Coalesce hints at the
        // same cooldown and always poll this already selected local route.
        if (fromHint && hintTimer === null)
          hintTimer = setTimeout(() => {
            hintTimer = null;
            maybePoll();
          }, remaining);
        return;
      }
      if (hintTimer !== null) {
        clearTimeout(hintTimer);
        hintTimer = null;
      }
      void runRef.current({ kind: "poll" });
    };
    pollHint.current = () => maybePoll(true);
    const tick = () => maybePoll();
    const timer = setInterval(tick, NATIVE_GROUP_POLL_MS);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("focus", tick);
    window.addEventListener("online", tick);
    return () => {
      clearInterval(timer);
      if (hintTimer !== null) clearTimeout(hintTimer);
      pollHint.current = () => {};
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("focus", tick);
      window.removeEventListener("online", tick);
    };
  }, [hasSnapshot, ownerId, conversationId]);
  async function stepUpForApproval() {
    if (working.current || recoveryBlocked.current || !currentOwner()) return;
    working.current = true;
    setBusy(true);
    setFailed(false);
    try {
      if (await requestStepUp()) {
        if (alive.current && currentOwner())
          setSnapshot((previous) =>
            previous ? { ...previous, cutoverNeedsStepUp: false, requestNeedsStepUp: false } : previous,
          );
      } else if (alive.current && currentOwner()) setFailed(true);
    } catch {
      if (alive.current && currentOwner()) setFailed(true);
    } finally {
      working.current = false;
      if (alive.current && currentOwner()) setBusy(false);
    }
  }
  const status = snapshot?.status;
  const head = status?.restartFrom ?? null;
  const self = snapshot?.self.deviceId;
  const request = status?.state === "unrequested" || restartOpen;
  const needsConsent =
    status?.state === "pending" &&
    self !== undefined &&
    !status.consentedDeviceIds.includes(self);
  const pending = snapshot?.transitionPending === true;
  const blocked = snapshot?.transitionBlocked === true;
  const eligible = status?.eligibleMembers ?? [];
  const wideSelection = status?.wide16Available === true && status.nativeRequiredLegacy === true;
  const deviceLimit = wideSelection ? MAX_WIDE_GROUP_DEVICES : MAX_NATIVE_GROUP_DEVICES;
  const allCandidates = eligible.flatMap((member) => member.devices);
  // With exactly one device for each participant, no device picker is needed.
  // Never pick a new device automatically if the other member has several.
  const singlePeer = productionDm && !productionGroup && eligible.length === 2 &&
    eligible.every(member => member.devices.length === 1) &&
    allCandidates.some(record => record.deviceId === self)
    ? allCandidates.find(record => record.deviceId !== self)?.deviceId : undefined;
  const singleGroupRoster=productionGroup && eligible.length>=2 && eligible.length<=4 && eligible.every(m=>m.devices.length===1) && allCandidates.some(d=>d.deviceId===self);
  const firstContactEnabled = productionDm && snapshot?.tofuEnabled === true;
  const trusted = new Set(productionDm ? snapshot?.trustedDeviceIds ?? snapshot?.pinnedDeviceIds ?? [] : []);
  const firstUse = new Set(firstContactEnabled ? snapshot?.firstUseDeviceIds ?? [] : []);
  const changed = new Set(productionDm ? snapshot?.changedDeviceIds ?? [] : []);
  const tofuPins = new Set(firstContactEnabled ? snapshot?.tofuDeviceIds ?? [] : []);
  // The standalone thread already links to key management in its header.
  const threadHasKeyLink = productionDm && typeof window !== "undefined" &&
    window.location.pathname === "/secure-messages" && new URLSearchParams(window.location.search).get("thread") === "true";
  const number = new Intl.NumberFormat(language);
  const owners = Array.from(new Set([...eligible.map(m => m.ownerId), ...(status?.roster ?? []).map(r => r.expectedOwnerId)]));
  const personName = (id: string) => {
    const person = participants.find(p => p.id === id);
    const member = group.member + " " + number.format(owners.indexOf(id) + 1);
    if (!person?.name) return person?.username ? "@" + person.username : owners.includes(id) ? member : group.member;
    if (person.username) return person.name + " (@" + person.username + ")";
    return participants.some(p => p.id !== id && p.name === person.name) ? person.name + " · " + member : person.name;
  };
  const memberLabel = (id:string) => <bdi>{personName(id)}</bdi>;
  const records = [...allCandidates, ...(status?.roster ?? [])];
  const ownerOf = (id:string) => records.find(r => r.deviceId === id)?.expectedOwnerId;
  const deviceLabel = (id:string) => {
    if (id === self) return device.thisBrowser;
    const siblings = [...new Set(records.filter(r => r.expectedOwnerId === ownerOf(id)).map(r => r.deviceId))].sort();
    return contact.device + " " + number.format(siblings.indexOf(id) + 1);
  };
  const peerLabel = (id:string) => {
    const owner = ownerOf(id);
    return owner ? personName(owner) + (new Set(records.filter(r => r.expectedOwnerId === owner).map(r => r.deviceId)).size > 1 ? " · " + deviceLabel(id) : "") : group.member;
  };
  const accessibleCodeLabel = (id:string) => productionDm ? guide.code + ": " + peerLabel(id) : group.verify + ": " + id;
  // Choose only one candidate per other owner by default: their sole device
  // (still requires independent proof), or a single exact local pin. Leave
  // ambiguous lists unselected; never include extra local devices implicitly.
  const defaults = productionDm ? eligible.flatMap(member => {
    if (member.ownerId === ownerId) return [];
    const candidates = member.devices.length === 1 ? member.devices : member.devices.filter(r => trusted.has(r.deviceId));
    if (candidates.length === 1) return [candidates[0]!.deviceId];
    if (firstContactEnabled && candidates.length === 0) {
      const first = member.devices.filter(r => firstUse.has(r.deviceId));
      if (first.length === 1) return [first[0]!.deviceId];
    }
    return [];
  }) : [];
  const selectedIds = allCandidates.filter(r =>
    r.deviceId === self || r.deviceId === singlePeer || singleGroupRoster || (selected ?? defaults).includes(r.deviceId),
  ).map(r => r.deviceId).sort();
  const selectedForApproval = request
    ? selectedIds
    : (status?.roster.map((record) => record.deviceId).sort() ?? []);
  const otherIds = selectedForApproval.filter((id) => id !== self);
  // A first-use candidate is available only under this browser's explicitly
  // selected profile, never on a previously pinned or changed account. If
  // another device of that account is selected, require independent proof.
  const automaticFirstIds = otherIds.filter(id => firstUse.has(id) &&
    !fingerprintPattern.test(fingerprints[id]?.trim() ?? "") &&
    otherIds.filter(other => ownerOf(other) === ownerOf(id)).length === 1);
  const unverifiedIds = otherIds.filter(id => !trusted.has(id) && !automaticFirstIds.includes(id));
  const changedSelected = otherIds.some(id => changed.has(id)) || (request && eligible.some(member =>
    member.ownerId !== ownerId && member.devices.length > 0 &&
    !member.devices.some(record => trusted.has(record.deviceId)) &&
    member.devices.some(record => changed.has(record.deviceId))));
  const firstContactShown = automaticFirstIds.length > 0 || otherIds.some(id => tofuPins.has(id));
  const validateFingerprints =
    otherIds.length > 0 &&
    unverifiedIds.every((id) =>
      fingerprintPattern.test(fingerprints[id]?.trim() ?? ""),
    );
  const completeMembers =
    eligible.length >= 2 && eligible.length <= (wideSelection ? 8 : 4) &&
    eligible.every((member) => {
      const count = member.devices.filter((record) =>
        selectedIds.includes(record.deviceId),
      ).length;
      return count >= 1 && count <= 2;
    });
  const validRequest = Boolean(
    self &&
    selectedIds.includes(self) &&
    completeMembers &&
    selectedIds.length >= 2 &&
    selectedIds.length <= deviceLimit &&
    validateFingerprints &&
    snapshot?.restartAllowed,
  );
  const validConsent = Boolean(
    self &&
    selectedForApproval.includes(self) &&
    validateFingerprints &&
    selectedForApproval.length >= 2 &&
    !blocked,
  );
  const nativeRequired = requiredPending || status?.nativeRequired === true;
  const nativeRequiredLegacy =
    requiredLegacy || status?.nativeRequiredLegacy === true;
  const mandatoryEncryption = nativeRequired || nativeRequiredLegacy;
  const nativeClosed =
    closedNative ||
    mandatoryEncryption ||
    status?.plaintextWritesClosed === true;
  const uploadDraining = status?.legacyUploadDrainPending === true;
  const approvalPending = snapshot?.cutoverPending === true;
  const approvedIds = status?.activationApprovedDeviceIds ?? [];
  const selfApproved = Boolean(self && approvedIds.includes(self));
  const canApprove = Boolean(
    !policyWaiting &&
    cutoverEnabled &&
    status?.cutoverAvailable &&
    snapshot?.canSend &&
    snapshot.locallyVerified &&
    !nativeClosed &&
    !approvalPending &&
    !selfApproved &&
    !blocked &&
    !busy &&
    !restartOpen,
  );
  // Never retarget a chosen file to a new generation/roster. Keep the
  // browser File only in memory, and never read or upload it on selection.
  const fileReady=mediaEnabled && !uploadDraining && !!snapshot?.canSend && !!head && !blocked && !restartOpen;
  const selectedFile=fileReady && fileChoice && sameGeneration(head,fileChoice.head)?fileChoice:null;
  const showDeadline = productionDm && !failed && !blocked && !snapshot?.locallyBlocked && (
    (status?.state === "unrequested" && status.asyncSetupAvailable) ||
    ((status?.state === "pending" || status?.state === "quarantined") && status.asyncSetup === "async-v1" && !restartOpen) ||
    (restartOpen && status?.asyncSetupAvailable)
  );
  const showRosterIds = productionDm && !failed && !blocked && !snapshot?.locallyBlocked &&
    (request || needsConsent) && (!request || singlePeer || singleGroupRoster) && otherIds.length > 0;
  const needsDeviceChoice = productionDm && request && eligible.some(member =>
    member.ownerId !== ownerId && member.devices.length > 1 && !member.devices.some(record => selectedIds.includes(record.deviceId)));

  useEffect(()=>{
    if(!fileReady || !head || (fileChoice && !sameGeneration(head,fileChoice.head)))setFileChoice(null);
  },[fileReady,head?.generation,head?.groupId,head?.rosterHash,fileChoice]);
  const maxFileLabel=new Intl.NumberFormat(language).format(NATIVE_DM_MEDIA_MAX_BYTES / (1024*1024))+" MiB";
  const showRestart =
    !policyWaiting &&
    snapshot?.restartAllowed &&
    head !== null &&
    !request &&
    !pending &&
    !blocked &&
    !approvalPending;
  function renderDeviceChoices() {
    return eligible.map((member, index) => (
      <fieldset
        key={member.ownerId}
        className="min-w-0 space-y-2 rounded-lg border border-border p-3"
        disabled={busy}
      >
        <legend className="max-w-full px-1 text-sm font-medium">
          {productionDm ? memberLabel(member.ownerId) : <>{group.member} {index + 1}</>}
        </legend>
        <code className="block break-all text-xs text-muted-foreground">
          {member.ownerId}
        </code>
        {member.devices.length === 0 && (
          <p className="text-sm text-muted-foreground">
            {device.empty}
          </p>
        )}
        {member.devices.map((record) => (
          <label
            key={record.deviceId}
            className="flex min-h-11 items-center gap-2 text-sm"
          >
            <input
              type="checkbox"
              checked={selectedIds.includes(record.deviceId)}
              disabled={
                record.deviceId === self ||
                busy ||
                (!selectedIds.includes(record.deviceId) &&
                  (selectedIds.length >=
                    deviceLimit ||
                    member.devices.filter((candidate) =>
                      selectedIds.includes(candidate.deviceId),
                    ).length >= 2))
              }
              onChange={() => toggle(record.deviceId)}
            />
            <span>{productionDm ? deviceLabel(record.deviceId) : record.deviceId}</span>
            {productionDm && <code dir="ltr" className="break-all text-xs text-muted-foreground">{record.deviceId}</code>}
            {!productionDm && record.deviceId === self && (
              <span className="text-xs text-muted-foreground">
                {device.thisBrowser}
              </span>
            )}
          </label>
        ))}
      </fieldset>
    ));
  }
  function toggle(id: string) {
    setSelected(selectedIds.includes(id) ? selectedIds.filter(value => value !== id) : [...selectedIds, id]);
    setFingerprints((previous) =>
      Object.fromEntries(
        Object.entries(previous).filter(([key]) => key !== id),
      ),
    );
  }
  function approve() {
    if (busy || (request ? !validRequest : !validConsent)) return;
    const proof = Object.fromEntries(
      otherIds.filter(id => fingerprintPattern.test(fingerprints[id]?.trim() ?? "")).map((id) => [id, fingerprints[id]!.trim()]),
    );
    const firstUseSelection = automaticFirstIds.length ? {firstUseDeviceIds:automaticFirstIds} : {};
    void run(
      request
        ? {
            kind: "request",
            selectedDeviceIds: selectedIds,
            ...(capacityForSelection(eligible.length, selectedIds.length) ? { capacityTier: "wide16" as const } : {}),
            fingerprints: proof,
            ...firstUseSelection,
            expectedHead: head,
          }
        : { kind: "consent", fingerprints: proof, ...firstUseSelection, expectedHead: head },
    );
  }
  // A fresh explicit account-wide opt-in authorizes background setup only
  // with an exact trusted local identity, or a fresh first-contact identity
  // under the browser's explicitly acknowledged first-use policy. Changed
  // devices, ambiguous rosters, restarts and cutover stay explicit.
  useEffect(() => {
    const mandatoryFirstContact = firstContactEnabled && mandatoryEncryption && !productionGroup &&
      (head === null || (head.generation === 1 && needsConsent));
    const selectedPeer = mandatoryFirstContact && selected === null && Object.keys(fingerprints).length === 0 &&
      eligible.length === 2 && selectedForApproval.length === 2 && selectedForApproval.includes(self ?? "") &&
      otherIds.length === 1 && ownerOf(otherIds[0]!) !== ownerId ? otherIds[0] : undefined;
    const autoPeer = selectedPeer ?? singlePeer;
    if ((!accountDefault && !mandatoryFirstContact) || !productionDm || (closedNative && !mandatoryFirstContact) || busy || failed || blocked ||
        pending || restartOpen || !autoPeer || (!trusted.has(autoPeer) && !automaticFirstIds.includes(autoPeer)) ||
        snapshot?.locallyBlocked || (!snapshot?.status.asyncSetupAvailable && snapshot?.status.asyncSetup !== "async-v1") ||
        typeof document === "undefined" || document.visibilityState !== "visible" || navigator.onLine === false ||
        unverifiedIds.length !== 0 || !currentOwner() || working.current) return;
    // Elect one deterministic automatic initiator to prevent two browsers
    // racing their locally persisted request intents. The other may still
    // initiate explicitly rather than waiting for its peer to visit.
    const start = request && head === null && validRequest && self !== undefined && self < autoPeer;
    const consent = needsConsent && validConsent && selectedForApproval.length === 2 &&
      (trusted.has(autoPeer) || (mandatoryFirstContact && automaticFirstIds.includes(autoPeer)));
    if (!start && !consent) return;
    const key = JSON.stringify([start ? "request" : "consent", head, autoPeer]);
    if (autoAttempted.current.has(key)) return;
    autoAttempted.current.add(key);
    void runRef.current(start
      ? { kind: "request", selectedDeviceIds: selectedIds, fingerprints: {}, ...(automaticFirstIds.length ? { firstUseDeviceIds: automaticFirstIds } : {}), expectedHead: null }
      : { kind: "consent", fingerprints: {}, ...(automaticFirstIds.length ? { firstUseDeviceIds: automaticFirstIds } : {}), expectedHead: head });
  }, [accountDefault, productionDm, productionGroup, closedNative, busy, failed, blocked, pending, restartOpen,
    firstContactEnabled, mandatoryEncryption, singlePeer, snapshot, request, head, validRequest, needsConsent, validConsent,
    selected, fingerprints]);
  // A saved approval or a roster returned by the server is not local proof
  // of key ownership. Do not mark the conversation ready on those alone.
  const interrupted = failed || policyWaiting || blocked || !!snapshot?.locallyBlocked || status?.state === "invalidated";
  const locallyReady = !interrupted && !pending && !restartOpen && snapshot?.locallyVerified === true &&
    status?.state === "active" && snapshot.canSend && status.plaintextWritesClosed === true;
  const stage = !snapshot ? 0 : status?.state === "active" && snapshot.locallyVerified && !restartOpen ? 2 : 1;
  return (
    <section
      aria-label={productionGroup?groupReleaseCopy(language).group:productionDm?accountCopy.title:group.title}
      className="min-w-0 space-y-4 rounded-2xl border border-border bg-card p-3 text-card-foreground sm:p-5 [overflow-wrap:anywhere]"
      aria-busy={busy}
    >
      {productionDm && <header className="space-y-3">
        <h2 className="flex min-w-0 items-center gap-3 text-lg font-semibold leading-tight">
          {locallyReady ? <ShieldCheck className="size-6 shrink-0 text-primary-text" aria-hidden="true"/> : <LockKeyhole className="size-6 shrink-0 text-primary-text" aria-hidden="true"/>}
          {locallyReady ? cutoverCopy.list : guide.title}
        </h2>
        {!locallyReady && <>
          <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">{firstContactEnabled ? tofu.description : guide.why}</p>
          {!interrupted && <ol aria-label={offlineCopy.progress} className="grid gap-1 rounded-xl bg-muted/50 p-1 sm:grid-cols-3">
            {[guide.browser,firstContactEnabled ? tofu.key : guide.people,guide.activate].map((label,index) => <li key={label} aria-current={index===stage?"step":undefined}
              className={`flex min-w-0 items-center gap-2 rounded-lg px-2 py-2 text-sm ${index===stage?"bg-card font-semibold text-foreground shadow-sm":"text-muted-foreground"}`}>
              {index<stage ? <Check className="size-4 shrink-0 text-primary-text" aria-hidden="true"/> : <b aria-hidden="true" className="grid size-5 shrink-0 place-items-center rounded-full border border-current text-xs tabular-nums">{new Intl.NumberFormat(language).format(index+1)}</b>}
              {label}
            </li>)}
          </ol>}
        </>}
      </header>}
      <div className="flex flex-wrap items-center gap-2">
        {!snapshot && !policyWaiting && (
          <Button
            type="button"
            className="min-h-11"
            disabled={busy}
            onClick={() => void run({ kind: "enroll" })}
          >
            {productionDm ? accountCopy.setup : dm.setup}
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          disabled={busy}
          onClick={() => void run({ kind: "refresh" })}
        >
          <RefreshCw className="size-4 shrink-0" aria-hidden="true"/>{dm.refresh}
        </Button>
        {!threadHasKeyLink && <a
          href={nativeDevicePath}
          className="inline-flex min-h-11 items-center rounded-md px-2 text-sm text-primary-text underline underline-offset-2"
        >
          {productionDm ? accountCopy.manage : device.title}
        </a>}
      </div>
      {policyWaiting && (
        <p role="status" className="text-sm text-muted-foreground">
          {requiredLegacyCopy.frozen}
        </p>
      )}
      {(requiredPending || requiredLegacy) && !snapshot && !policyWaiting && (
        <p className="text-sm text-muted-foreground">{requiredCopy.pending}</p>
      )}
      {busy && !snapshot && (
        <p role="status" className="text-sm text-muted-foreground">
          {inbox.checking}
        </p>
      )}
      {(failed || snapshot?.locallyBlocked) && (
        <p
          role="alert"
          className="rounded-lg border border-border p-3 text-sm text-destructive"
        >
          {dm.blocked}
        </p>
      )}
      {firstContactShown && <aside className="rounded-xl border border-border bg-muted/40 p-3 text-sm" role="status"><strong className="block">{tofu.title}</strong><p className="mt-1 text-muted-foreground">{tofu.description}</p></aside>}
      {changedSelected && <aside className="rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm" role="alert"><strong className="block text-destructive">{tofu.changed}</strong><p className="mt-1 text-muted-foreground">{tofu.check}</p></aside>}
      {snapshot && !policyWaiting && (
        <>
          {!productionDm && (
            <div className="space-y-1">
              <label
                htmlFor="native-group-self-fingerprint"
                className="text-sm font-semibold"
              >
                {dm.fingerprint}
              </label>
              <input
                id="native-group-self-fingerprint"
                readOnly
                value={snapshot.fingerprint}
                className="min-h-11 w-full rounded-lg border border-border bg-muted px-2 font-mono text-sm"
              />
            </div>
          )}
          {productionDm && !productionGroup && status && !restartOpen && !failed && !pending && !blocked && !snapshot.locallyBlocked && (
            <NativeDmSetupProgress status={status}/>
          )}
          {pending && (
            <div className="space-y-2">
              <p role="status" className="text-sm text-muted-foreground">{restart.restartPending}</p>
              {snapshot.requestNeedsStepUp && <Button type="button" variant="outline" disabled={busy}
                onClick={() => void stepUpForApproval()}>{t("stepUp.confirmIdentity")}</Button>}
            </div>
          )}
          {head &&
            !snapshot.restartAllowed &&
            !blocked &&
            head.generation >= 8 && (
              <p className="text-sm text-muted-foreground">
                {restart.restartLimit}
              </p>
            )}
          {showRestart && (
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              disabled={busy}
              onClick={() => {
                setRestartOpen(true);
                setSelected(null);
                setFingerprints({});
              }}
            >
              {productionDm ? guide.reverify : restart.restart}
            </Button>
          )}
          {(request || needsConsent) &&
            !pending &&
            !blocked &&
            !approvalPending &&
            (!request || snapshot.restartAllowed) && (
              <section className="min-w-0 space-y-4 rounded-xl border border-border p-3 sm:p-4">
                {productionDm && <h3 className="flex items-center gap-2 text-base font-semibold"><Fingerprint className="size-5 shrink-0 text-primary-text" aria-hidden="true"/>{guide.people}</h3>}
                {request && head && (
                  <p className="rounded-lg border border-border p-3 text-sm">
                    {mandatoryEncryption || productionDm ? requiredCopy.restartBoundary : restart.restartBoundary}
                    {productionGroup && <> {groupFileNotice(language).beforeChange}</>}
                  </p>
                )}
                <p className="text-sm text-muted-foreground">
                  {productionDm ? (unverifiedIds.length > 0 || needsDeviceChoice) && guide.verify : request && !singlePeer && !singleGroupRoster ? group.select : ""}
                </p>
                {productionDm && request && eligible.filter(member => member.ownerId !== ownerId && !member.devices.some(r => selectedIds.includes(r.deviceId))).map(member =>
                  member.devices.length === 0
                    ? <p key={member.ownerId} className="text-sm" role="status"><bdi className="font-semibold">{personName(member.ownerId)}</bdi>: {contact.notReady}</p>
                    : <ContactCodePicker key={JSON.stringify([member.ownerId,member.devices.map(r => r.deviceId).sort()])}
                        label={guide.code + ": " + personName(member.ownerId)} mismatch={contact.mismatch} disabled={busy}
                        match={code => {
                          // Only a code entered by the user may select a device. Do
                          // not offer candidates' published fingerprints as input.
                          const matches = member.devices.filter(r => snapshot.restartCandidates.some(candidate =>
                            candidate.record.expectedOwnerId === member.ownerId && candidate.record.deviceId === r.deviceId && candidate.fingerprint === code));
                          if (matches.length !== 1 || selectedIds.length >= deviceLimit) return false;
                          const id = matches[0]!.deviceId;
                          setSelected([...selectedIds, id]);
                          setFingerprints(prev => ({...prev, [id]:code}));
                          return true;
                        }}/>
                )}
                {request && !singlePeer && !singleGroupRoster && (
                  productionDm ? <details className="rounded-lg border border-border px-3">
                    <summary className="cursor-pointer py-3 text-sm font-medium">{contact.choose}</summary>
                    <div className="space-y-3 pb-3">{renderDeviceChoices()}</div>
                  </details> : renderDeviceChoices()
                )}
                {unverifiedIds.length > 0 && (
                  <fieldset className="min-w-0 space-y-3" disabled={busy}>
                    <legend className="mb-1 text-sm leading-5 text-muted-foreground">
                      {productionDm ? guide.code : group.verify}
                    </legend>
                    {unverifiedIds.map((id) => (
                      <label key={id} className="block space-y-1 text-sm">
                        {productionDm ? <bdi className="block font-semibold">{peerLabel(id)}</bdi> : <code className="block break-all text-xs text-muted-foreground" dir="ltr">{id}</code>}
                        <textarea
                          aria-label={accessibleCodeLabel(id)}
                          value={fingerprints[id] ?? ""}
                          onChange={(event) =>
                            setFingerprints((previous) => ({
                              ...previous,
                              [id]: event.target.value,
                            }))
                          }
                          dir="ltr" autoCapitalize="none"
                          rows={2}
                          className="w-full rounded-lg border border-border bg-background p-3 font-mono text-sm"
                          autoComplete="off"
                          spellCheck={false}
                        />
                      </label>
                    ))}
                  </fieldset>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    className="min-h-11"
                    disabled={busy || (request ? !validRequest : !validConsent)}
                    onClick={approve}
                  >
                    {request
                      ? head
                        ? productionDm ? guide.reverify : restart.restart
                        : productionDm ? guide.start : mandatoryEncryption ? requiredCopy.request : dm.request
                      : productionDm ? guide.approve : mandatoryEncryption ? requiredCopy.agree : dm.agree}
                  </Button>
                  {restartOpen && (
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-11"
                      disabled={busy}
                      onClick={() => {
                        setRestartOpen(false);
                        setSelected(null);
                        setFingerprints({});
                      }}
                    >
                      {t("common.cancel")}
                    </Button>
                  )}
                </div>
              </section>
            )}
          {productionDm && !failed && !blocked && !snapshot.locallyBlocked &&
            (request || status?.state === "pending" || status?.state === "quarantined") &&
            <details className="rounded-lg border border-border px-3">
              <summary className="cursor-pointer py-3 text-sm font-medium">{dm.fingerprint}</summary>
              <div className="pb-3"><NativeOwnFingerprint ownerId={ownerId} fingerprint={snapshot.fingerprint} explainExchange={request || needsConsent}/></div>
            </details>}
          {(showDeadline || showRosterIds) && <details className="rounded-lg border border-border px-3 text-sm text-muted-foreground">
            <summary className="cursor-pointer py-3 font-medium text-foreground">{accountCopy.details}</summary>
            {showDeadline && <p className="pb-3">{offlineCopy.setupWindow}</p>}
            {showRosterIds && <ul className="space-y-2 pb-3">{otherIds.map(id => <li key={id}>
              <bdi>{peerLabel(id)}</bdi>
              <code dir="ltr" className="block break-all text-xs">{ownerOf(id)}</code>
              <code dir="ltr" className="block break-all text-xs">{id}</code>
            </li>)}</ul>}
          </details>}
          {mandatoryEncryption && !(nativeRequiredLegacy && requiredLegacy) && (
            <p className="rounded-lg border border-border p-3 text-sm text-muted-foreground">
              {nativeRequiredLegacy
                ? requiredLegacyCopy.boundary
                : requiredCopy.boundary}
            </p>
          )}
          {!mandatoryEncryption && (cutoverEnabled || nativeClosed) && (!accountDefault || nativeClosed || status?.state === "active" || approvalPending) && (
            <section className="space-y-3 rounded-xl border border-border p-3">
              {nativeClosed ? (
                <h3 role="status" className="text-sm font-semibold">
                  {cutoverCopy.closed}
                </h3>
              ) : (
                <>
                  <h3 className="text-sm font-semibold">{cutoverCopy.title}</h3>
                  <p className="text-sm text-muted-foreground">
                    {cutoverCopy.boundary}
                  </p>
                  {status?.state === "active" && (
                    <p role="status" className="text-sm">
                      {cutoverCopy.progress}:{" "}
                      <span className="font-medium">
                        {approvedIds.length}/{status.roster.length}
                      </span>
                    </p>
                  )}
                  {selfApproved && (
                    <p role="status" className="text-sm">
                      {cutoverCopy.approved}
                    </p>
                  )}
                  {approvalPending && (
                    <p role="status" className="text-sm text-muted-foreground">
                      {cutoverCopy.pending}
                    </p>
                  )}
                  {snapshot.cutoverNeedsStepUp && (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy}
                      onClick={() => void stepUpForApproval()}
                    >
                      {t("stepUp.confirmIdentity")}
                    </Button>
                  )}
                  {snapshot.cutoverExpired && !selfApproved && (
                    <p role="status" className="text-sm text-muted-foreground">
                      {cutoverCopy.expired}
                    </p>
                  )}
                  {status?.cutoverBlocked && (
                    <p role="status" className="text-sm text-muted-foreground">
                      {status.cutoverBlocked === "pending_legacy_writes"
                        ? cutoverCopy.blockedWrites
                        : cutoverCopy.blockedTransport}
                    </p>
                  )}
                  {!snapshot.locallyVerified && !approvalPending && (
                    <p className="text-sm text-muted-foreground">
                      {cutoverCopy.blockedDevice}
                    </p>
                  )}
                  {!selfApproved &&
                    !approvalPending &&
                    status?.state === "active" &&
                    !blocked && (
                      <>
                        {productionDm && status.asyncSetup === "async-v1" && (
                          <p id={approvalWindowId} className="text-sm text-muted-foreground">{offlineCopy.approvalWindow}</p>
                        )}
                        {!accountDefault && <label className="flex min-h-11 items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            aria-describedby={productionDm && status.asyncSetup === "async-v1" ? approvalWindowId : undefined}
                            checked={cutoverAcknowledged}
                            disabled={!canApprove}
                            onChange={(event) =>
                              setCutoverAcknowledged(event.target.checked)
                            }
                          />
                          {cutoverCopy.acknowledge}
                        </label>}
                        <Button
                          type="button"
                          disabled={!canApprove || (!accountDefault && !cutoverAcknowledged)}
                          aria-describedby={productionDm && status.asyncSetup === "async-v1" ? approvalWindowId : undefined}
                          onClick={() => {
                            if (canApprove && (accountDefault || cutoverAcknowledged))
                              void run({
                                kind: "approveCutover",
                                expectedHead: head,
                                acknowledged: true,
                              });
                          }}
                        >
                          {cutoverCopy.approve}
                        </Button>
                      </>
                    )}
                </>
              )}
            </section>
          )}
          {status?.state === "invalidated" ? (
            <p role="status" className="text-sm text-muted-foreground">
              {productionDm ? groupReleaseCopy(language).rekey : mandatoryEncryption ? requiredCopy.invalidated : dm.invalidated}
              {productionGroup && closedNative && <> {groupFileNotice(language).afterChange}</>}
            </p>
          ) : !snapshot.canSend || (productionGroup && !nativeClosed) ||
            restartOpen ||
            pending ||
            blocked ||
            ((closedNative || mandatoryEncryption) &&
              !status?.plaintextWritesClosed) ? (
            !productionDm || (!request && !needsConsent && !pending && !blocked && !approvalPending) ? (
              <p role="status" className="text-sm text-muted-foreground">{mandatoryEncryption ? requiredCopy.pending : inbox.waiting}</p>
            ) : null
          ) : (
            <section className="@container/native-composer min-w-0 space-y-4 border-t border-border pt-4">
              <p role="status" className="text-sm text-muted-foreground">
                {productionDm && !productionGroup && status?.state === "active" && status.plaintextWritesClosed && snapshot.locallyVerified
                  ? offlineCopy.delivery
                  : mandatoryEncryption ? requiredCopy.ready : inbox.ready}
              </p>
              {snapshot.hasEarlierMessages &&
                historyLimit < NATIVE_HISTORY_MAX && (
                  <div className="space-y-1">
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-11"
                      disabled={busy}
                      onClick={() => {
                        const limit = Math.min(
                          historyLimit + NATIVE_HISTORY_PAGE,
                          NATIVE_HISTORY_MAX,
                        );
                        setHistoryLimit(limit);
                        void run({
                          kind: "history",
                          expectedHead: head,
                          historyLimit: limit,
                        });
                      }}
                    >
                      {t("chat.loadEarlier")}
                    </Button>
                  </div>
                )}
              {snapshot.messages.length >= NATIVE_HISTORY_PAGE && (
                <p className="text-xs text-muted-foreground">
                  {requiredCopy.retainedHistory}
                </p>
              )}
              <ol aria-label={inbox.conversations} className="space-y-2">
                {snapshot.messages.map((message) => (
                  <li
                    key={message.seq}
                    className={`flex ${message.deviceId === self ? "justify-end" : "justify-start"}`}
                  >
                    <div className={`min-w-0 max-w-[88%] space-y-1 rounded-2xl px-3 py-2.5 ${message.deviceId===self ? "rounded-ee-sm border border-primary/20 bg-primary/10" : "rounded-es-sm border border-border bg-muted"}`}>
                      {productionGroup && <bdi className="block text-xs font-medium">{memberLabel(status?.roster.find(r=>r.deviceId===message.deviceId)?.expectedOwnerId ?? message.deviceId)}</bdi>}
                      {!productionDm && <code className="block break-all text-xs text-muted-foreground">{message.deviceId}</code>}
                      {message.attachment ? (
                        <div className="space-y-2">
                          <p className="font-medium break-all text-sm">
                            {message.attachment.name}
                          </p>
                          <Button
                            type="button"
                            variant="outline"
                            disabled={busy || !mediaEnabled || uploadDraining}
                            onClick={() =>
                              void run({
                                kind: "downloadAttachment",
                                seq: message.seq,
                                expectedHead: head,
                              })
                            }
                          >
                            {mediaCopy.downloadFile}
                          </Button>
                        </div>
                      ) : (
                        <p className="whitespace-pre-wrap break-words text-sm">
                          {message.text}
                        </p>
                      )}
                    </div>
                  </li>
                ))}
              </ol>
              {!snapshot.messages.length && (
                <p className="text-sm text-muted-foreground">
                  {inbox.noMessages}
                </p>
              )}
              {snapshot.locallyVerified &&
                snapshot.messages.some((message) => !message.attachment) &&
                head && (
                  <NativeHistoryArchiveEntry
                    key={head.groupId}
                    ownerId={ownerId}
                    loadCurrentThreads={async () => {
                      if (!currentOwner()) throw Error("NATIVE_ARCHIVE_SNAPSHOT_CHANGED");
                      const current = await nativeGroup(
                        ownerId,
                        conversationId,
                        {
                          kind: "history",
                          expectedHead: head,
                          historyLimit: NATIVE_HISTORY_MAX,
                          ...(nativeRequired
                            ? { requireNativeRequired: true as const }
                            : {}),
                          ...(nativeRequiredLegacy
                            ? {
                                requireNativeRequiredLegacy: true as const,
                                expectedNativeRequiredLegacyPolicy:
                                  nativeRequiredLegacyPolicy(
                                    status?.nativeRequiredLegacyArchive ?? null,
                                  ) ?? undefined,
                              }
                            : {}),
                        },
                      );
                      if (
                        !currentOwner() ||
                        !current.canSend ||
                        !current.locallyVerified ||
                        current.status.state !== "active" ||
                        !sameGeneration(current.status.restartFrom, head) ||
                        !current.messages.some((message) => !message.attachment)
                      )
                        throw Error("NATIVE_ARCHIVE_SNAPSHOT_CHANGED");
                      return [
                        {
                          conversationId,
                          generation: head.generation,
                          groupId: head.groupId,
                          rosterHash: head.rosterHash,
                          messages: current.messages
                            .filter((message) => !message.attachment)
                            .map(({ seq, deviceId, text }) => ({
                              seq,
                              deviceId,
                              text,
                            })),
                        },
                      ];
                    }}
                  />
                )}
              <form
                className="flex flex-wrap items-end justify-end gap-2 rounded-2xl border border-border bg-background p-2 focus-within:border-primary/60 @lg/native-composer:flex-nowrap"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!busy && text.trim())
                    void run({ kind: "send", text, expectedHead: head });
                }}
              >
                <textarea
                  aria-label={inbox.write}
                  placeholder={inbox.write}
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  rows={2}
                  maxLength={2000}
                  className="w-full min-w-0 flex-none resize-y rounded-xl bg-background p-2 text-sm leading-relaxed focus-visible:outline-2 focus-visible:outline-ring @lg/native-composer:w-auto @lg/native-composer:flex-1"
                />
                {mediaEnabled && (
                  <>
                    <input
                      ref={fileInput}
                      type="file"
                      hidden
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        if (!file || !fileReady || busy || !head) return;
                        setBadSize(false);
                        if (
                          file.size < 1 ||
                          file.size > NATIVE_DM_MEDIA_MAX_BYTES
                        ) {
                          setFileChoice(null);setBadSize(true);
                          return;
                        }
                        setFileChoice({file,head});
                      }}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-11"
                      disabled={busy || uploadDraining}
                      onClick={() => fileInput.current?.click()}
                    >
                      <Paperclip aria-hidden="true" className="size-4"/>{t("chat.attach")}
                    </Button>
                  </>
                )}
                <Button
                  type="submit"
                  className="min-h-11"
                  disabled={busy || !text.trim()}
                >
                  <Send aria-hidden="true" className="size-4"/>{inbox.send}
                </Button>
              </form>
              {selectedFile && <div role="group" aria-label={groupReleaseCopy(language).files} className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg border p-2 text-sm">
                <bdi className="min-w-0 flex-1 break-all">{selectedFile.file.name}</bdi>
                <span className="text-xs text-muted-foreground">{new Intl.NumberFormat(language,{style:"unit",unit:"byte",unitDisplay:"short"}).format(selectedFile.file.size)}</span>
                <Button type="button" variant="ghost" disabled={busy} onClick={()=>setFileChoice(null)}>{t("common.cancel")}</Button>
                <Button type="button" aria-label={inbox.send+": "+groupReleaseCopy(language).files} disabled={busy} onClick={()=>{
                  if(busy||!currentOwner()||!selectedFile||!fileReady||!sameGeneration(head,selectedFile.head))return;
                  setFileChoice(null);
                  void run({kind:"sendAttachment",file:selectedFile.file,expectedHead:selectedFile.head});
                }}>{inbox.send}</Button>
              </div>}
              {mediaBuild && productionDm && status?.plaintextWritesClosed && snapshot.locallyVerified && !mediaEnabled &&
                <a className="inline-flex min-h-11 items-center text-sm text-primary-text underline" href="/settings?section=account#settings-account-encrypted-files">{groupReleaseCopy(language).files}</a>}
              {mediaEnabled && uploadDraining && (
                <p role="status" className="text-xs text-muted-foreground">
                  {requiredLegacyCopy.uploadDraining}
                </p>
              )}
              {mediaEnabled && (
                <p role={badSize?"alert":undefined} className="text-xs text-muted-foreground">
                  {t("chat.attach")}: 1 – {maxFileLabel}
                </p>
              )}
            </section>
          )}
        </>
      )}
    </section>
  );
}

// A public verification code is not an account recovery key. Only retain the
// input locally, for this owner and candidate set, until an exact match.
function ContactCodePicker({label,mismatch,disabled,match}: {label:string;mismatch:string;disabled:boolean;match:(code:string)=>boolean}) {
  const id = useId();
  const [value,setValue] = useState("");
  const [invalid,setInvalid] = useState(false);
  return <label className="block space-y-1 text-sm font-medium">
    <bdi>{label}</bdi>
    <input type="text" value={value} dir="ltr" aria-label={label} disabled={disabled}
      autoComplete="off" autoCapitalize="none" spellCheck={false} aria-invalid={invalid}
      aria-describedby={invalid ? id : undefined} onChange={event => {
        const input = event.currentTarget.value.trim();
        if (input.length > 43) { setValue(""); setInvalid(true); return; }
        setValue(input);
        setInvalid(input.length === 43 && (!fingerprintPattern.test(input) || !match(input)));
      }} className="min-h-11 w-full rounded-lg border border-border bg-background px-3 font-mono"/>
    {invalid && <span id={id} role="status" className="block text-sm text-destructive">{mismatch}</span>}
  </label>;
}
