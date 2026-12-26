import { useId } from "react";
import { useI18n } from "@/lib/i18n";
import { nativeDmAccountCopy } from "@/lib/i18n/native-dm-account";
import { nativeDmOfflineCopy } from "@/lib/i18n/native-dm-offline";
import type { NativeGroupSnapshot } from "@/lib/e2ee/native-group";

/** Counts are received setup metadata, not recipient presence, readiness, or
 * proof that the listed devices are trustworthy. Never change approval or
 * send eligibility here. Only show the immutable current async generation. */
export function NativeDmSetupProgress({ status }: { status: NativeGroupSnapshot["status"] }) {
  const { language } = useI18n();
  const copy = nativeDmOfflineCopy(language);
  const titleId = useId();
  if (status.asyncSetup !== "async-v1" ||
      (status.state !== "pending" && status.state !== "quarantined")) return null;

  const roster = new Set(status.roster.map(record => record.deviceId));
  if (roster.size < 2 || !status.coordinatorDeviceId || !roster.has(status.coordinatorDeviceId)) return null;
  const recipients = new Set(roster);
  recipients.delete(status.coordinatorDeviceId);
  const count = (ids: readonly string[], expected: Set<string>) =>
    new Set(ids.filter(id => expected.has(id))).size;
  const published = count(status.publishedDeviceIds, recipients);
  const rows = [
    [copy.signedConsents, count(status.consentedDeviceIds, roster), roster.size],
    [copy.packages, published, recipients.size],
    [copy.confirmations, count(status.confirmedDeviceIds, roster), roster.size],
  ] as const;
  const expiredPackage = status.state === "pending" &&
    published === recipients.size && status.hasPackage === false;
  const number = new Intl.NumberFormat(language);

  return <section aria-labelledby={titleId} role="status" className="min-w-0 space-y-3 rounded-xl border border-border p-3">
    <h3 id={titleId} className="text-sm font-semibold">{copy.progress}</h3>
    <p className="text-sm text-muted-foreground">{copy.leaveAndReturn}</p>
    {expiredPackage && <p className="text-sm font-medium">{copy.packageExpired}</p>}
    <details className="rounded-lg border border-border px-3">
      <summary className="cursor-pointer py-3 text-sm font-medium">{nativeDmAccountCopy(language).details}</summary>
    <dl className="space-y-2 pb-3 text-sm">
      {rows.map(([label, total, expected]) => <div key={label} className="flex items-start justify-between gap-3">
        <dt className="min-w-0 break-words text-muted-foreground">{label}</dt>
        <dd className="shrink-0 tabular-nums">{number.format(total)}/{number.format(expected)}</dd>
      </div>)}
    </dl>
    </details>
  </section>;
}
