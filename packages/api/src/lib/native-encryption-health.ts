import { withTimeout } from "./resilience";

/** Diagnostic only. These are route-mount receipts, not an authorization
 * decision, proof of possession, remote availability or decryption proof. */
export type NativeEncryptionRuntime = { dm: boolean; group: boolean; files: boolean };
let mounted: NativeEncryptionRuntime | null = null;
export function recordNativeEncryptionRuntime(runtime: NativeEncryptionRuntime): void {
  mounted = { ...runtime };
}

type Counts = {
  required: boolean;
  dmAdmission: boolean;
  groupAdmission: boolean;
  rooms: number;
  awaitingCutover: number;
  oversizedGroups: number;
  expiredSetup: number;
  nearCapacity: number;
  terminalCapacity: number;
  consentWithoutDevice: number;
};
export type NativeEncryptionWarning = "unavailable" | "dmAdmission" | "groupAdmission" | "runtime" | "expiredSetup" | "oversizedGroups" | "nearCapacity" | "terminalCapacity" | "consentWithoutDevice";
export type NativeEncryptionHealth = { available: false; warnings: ["unavailable"] } | {
  available: true; counts: Counts; runtime: NativeEncryptionRuntime | null; warnings: NativeEncryptionWarning[];
};
type HealthDb = { $queryRaw: (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown> };
const inFlight = new WeakMap<object, Promise<unknown>>();
const unavailable = (): NativeEncryptionHealth => ({ available: false, warnings: ["unavailable"] });

// Read one consistent snapshot, without selecting IDs, device keys, message
// metadata or payloads. Scope matches the durable private-sending fence.
// A timed-out driver promise is not assumed canceled: coalesce further admin
// reads of that same connection until it settles, rather than pile them up.
export async function nativeEncryptionHealth(db: HealthDb, timeoutMs = 1800): Promise<NativeEncryptionHealth> {
  if (!db || typeof db.$queryRaw !== "function") return unavailable();
  let work = inFlight.get(db);
  if (!work) {
    work = Promise.resolve().then(() => db.$queryRaw`
      WITH scoped AS (
        SELECT c.id,c.type FROM public.conversation c
        WHERE public.incommon_private_sending_scope(c.id)
      ), heads AS (
        SELECT g."conversationId",g.generation,g.state,g.seq,g."expiresAt"
        FROM scoped c JOIN public.native_mls_v3_head h ON h."conversationId"=c.id
        JOIN public.native_mls_v3_generation g ON g."conversationId"=h."conversationId" AND g.generation=h.generation
      ) SELECT policy.enabled AS required, dm."acceptingNew" AS "dmAdmission", grp."acceptingNew" AS "groupAdmission",
        (SELECT count(*)::int FROM scoped) AS rooms,
        (SELECT count(*)::int FROM scoped c WHERE NOT EXISTS (SELECT 1 FROM public.native_mls_cutover x WHERE x."conversationId"=c.id)) AS "awaitingCutover",
        (SELECT count(*)::int FROM scoped c WHERE c.type='group' AND (SELECT count(*) FROM public.conversation_participant p WHERE p."conversationId"=c.id AND p.status='active')>4) AS "oversizedGroups",
        (SELECT count(*)::int FROM heads h WHERE h.state IN ('pending','quarantined') AND (h."expiresAt"<=now() AT TIME ZONE 'UTC' OR EXISTS (SELECT 1 FROM public.native_mls_v3_package p WHERE p."conversationId"=h."conversationId" AND p.generation=h.generation AND p."claimedAt" IS NULL AND p."expiresAt"<=now() AT TIME ZONE 'UTC'))) AS "expiredSetup",
        (SELECT count(*)::int FROM heads h WHERE h.state='active' AND h.seq>=480) AS "nearCapacity",
        (SELECT count(*)::int FROM heads h WHERE h.generation>=8 AND (h.state='invalidated' OR (h.state='active' AND h.seq>=512)
          OR (h.state IN ('pending','quarantined') AND (h."expiresAt"<=now() AT TIME ZONE 'UTC' OR EXISTS (SELECT 1 FROM public.native_mls_v3_package p WHERE p."conversationId"=h."conversationId" AND p.generation=h.generation AND p."claimedAt" IS NULL AND p."expiresAt"<=now() AT TIME ZONE 'UTC'))))) AS "terminalCapacity",
        (SELECT count(*)::int FROM public.native_mls_production_account_consent a WHERE a."withdrawnAt" IS NULL AND NOT EXISTS (SELECT 1 FROM public.native_mls_device d WHERE d."ownerId"=a."ownerId" AND d."revokedAt" IS NULL)) AS "consentWithoutDevice"
      FROM public.native_mls_private_sending_policy policy
      CROSS JOIN public.native_mls_production_enrollment_policy dm
      CROSS JOIN public.native_mls_production_group_policy grp
      WHERE policy.id='private-sending-v1' AND dm.id='ordinary-dm-v1' AND grp.id='ordinary-group-v1'
    `);
    inFlight.set(db, work);
    const clear = () => { if (inFlight.get(db) === work) inFlight.delete(db); };
    void work.then(clear, clear);
  }
  try {
    const result = await withTimeout(work, timeoutMs, "private encryption diagnostic");
    if (!Array.isArray(result) || result.length !== 1) return unavailable();
    const raw = result[0] as Partial<Counts> | null;
    if (!raw || typeof raw.required !== "boolean" || typeof raw.dmAdmission !== "boolean" || typeof raw.groupAdmission !== "boolean") return unavailable();
    const numeric = ["rooms", "awaitingCutover", "oversizedGroups", "expiredSetup", "nearCapacity", "terminalCapacity", "consentWithoutDevice"] as const;
    if (numeric.some(key => !Number.isSafeInteger(raw[key]) || raw[key]! < 0)) return unavailable();
    // Explicit projection, not a spread of the database response.
    const counts: Counts = {
      required: raw.required, dmAdmission: raw.dmAdmission, groupAdmission: raw.groupAdmission,
      rooms: raw.rooms!, awaitingCutover: raw.awaitingCutover!, oversizedGroups: raw.oversizedGroups!,
      expiredSetup: raw.expiredSetup!, nearCapacity: raw.nearCapacity!, terminalCapacity: raw.terminalCapacity!, consentWithoutDevice: raw.consentWithoutDevice!,
    };
    const runtime = mounted ? { ...mounted } : null;
    const warnings: NativeEncryptionWarning[] = [];
    if (counts.required && !counts.dmAdmission) warnings.push("dmAdmission");
    if (counts.required && !counts.groupAdmission) warnings.push("groupAdmission");
    if (counts.required && (!runtime?.dm || !runtime.group)) warnings.push("runtime");
    for (const key of ["expiredSetup", "oversizedGroups", "nearCapacity", "terminalCapacity", "consentWithoutDevice"] as const) {
      if (counts[key] > 0) warnings.push(key);
    }
    return { available: true, counts, runtime, warnings };
  } catch {
    // Never log raw failures, SQL parameters, cookies, identifiers or keys.
    return unavailable();
  }
}
