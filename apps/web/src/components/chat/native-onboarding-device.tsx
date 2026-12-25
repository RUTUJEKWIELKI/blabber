import { Button } from "@blabber/ui/components/button";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useSyncExternalStore } from "react";
import { nativeDmEnabled, nativeProductionBuild, nativeGroupRequiredEnabled, nativeHistoryArchiveEnabled } from "@/lib/e2ee/native-dm-config";
import { useI18n } from "@/lib/i18n";
import { nativeDeviceCopy } from "@/lib/i18n/native-device";
import { nativePolicyIntroCopy } from "@/lib/i18n/native-policy-intro";
import { nativeRequiredCopy } from "@/lib/i18n/native-required";
import { cachedViewer, subscribeViewer } from "@/lib/viewer-cache";
import { trpcClient } from "@/utils/trpc";

/** Onboarding is informational. Reading policy never enrolls, resets or exports any key. */
export function NativeOnboardingDevice({ownerId, busy, onSetup}: {ownerId: string; busy: boolean; onSetup: () => void}) {
  const {language} = useI18n();
  const cache = useQueryClient();
  const titleId = useId();
  const viewer = useSyncExternalStore(subscribeViewer, () => cachedViewer(cache));
  const enabled = !nativeProductionBuild && nativeDmEnabled() && viewer === ownerId;
  const checkPolicy = nativeGroupRequiredEnabled();
  const policy = useQuery({
    queryKey: ["native-encryption-onboarding", ownerId],
    queryFn: ({signal}) => trpcClient.chat.nativeEncryptionPolicyStatus.query(undefined, {signal}),
    enabled: enabled && checkPolicy,
    staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: true,
  });
  if (!enabled) return null;
  // When the database state is unknown, do not claim either that encryption is
  // mandatory or that ordinary messages are unaffected. Normal onboarding still works.
  if (checkPolicy && (!policy.isSuccess || policy.fetchStatus !== "idle" || typeof policy.data?.birthRequired !== "boolean")) return null;
  const mandatory = checkPolicy && policy.data?.birthRequired === true;
  const existingTransition = checkPolicy && (policy.data?.existing === "frozen" || policy.data?.existing === "complete");
  const required = nativeRequiredCopy(language), optional = nativeDeviceCopy(language), intro = nativePolicyIntroCopy(language);
  return <section aria-labelledby={titleId} className="space-y-2 rounded-xl border border-border bg-card p-4">
    <h3 id={titleId} className="font-semibold">{mandatory || existingTransition ? required.deviceTitle : optional.title}</h3>
    <p className="text-sm leading-5 text-muted-foreground">{mandatory ? required.onboarding : existingTransition ? intro.scope : optional.boundary}</p>
    {(mandatory || existingTransition) && <p className="text-sm leading-5 text-muted-foreground">{nativeHistoryArchiveEnabled() ? `${intro.backupSteps} ${required.archiveBoundary}` : intro.backupUnavailable}</p>}
    <Button type="button" variant="outline" className="min-h-11 w-full sm:w-auto" disabled={busy}
      onClick={() => { if (cachedViewer(cache) === ownerId) onSetup(); }}>
      {mandatory || existingTransition ? required.setup : optional.title}
    </Button>
  </section>;
}
