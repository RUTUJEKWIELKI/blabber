import { requireNativeMls as require, type NativeMlsTx } from "./native-mls-dm";

/**
 * Current hosted V3 write-admission gate. Call only after the canonical origin,
 * live session, room membership and caller device have been checked, inside
 * the existing owner-locked transaction. Preserve read/management operations.
 *
 * The portable account key supplements device authorization; it never
 * implies peer identity verification, replaces MLS or grants room membership.
 * Only the caller is gated: an independently verified offline recipient does
 * not need to be online merely to receive ciphertext.
 */
export async function requireNativeAccountRecoveryForWrite(tx: NativeMlsTx, ownerId: string): Promise<void> {
  const policies = await tx.$queryRaw<{ enabled: boolean }[]>`SELECT enabled FROM public.native_mls_account_recovery_policy
    WHERE id='account-recovery-v1' FOR SHARE`;
  require(policies.length === 1, 503, "unavailable");
  if (!policies[0]!.enabled) return;
  const roots = await tx.$queryRaw<{ configured: boolean }[]>`SELECT EXISTS (
    SELECT 1 FROM public.native_mls_account_recovery WHERE "ownerId"=${ownerId} AND "retiredAt" IS NULL
  ) AS configured`;
  require(roots.length === 1 && roots[0]!.configured, 409, "recovery_required");
}
