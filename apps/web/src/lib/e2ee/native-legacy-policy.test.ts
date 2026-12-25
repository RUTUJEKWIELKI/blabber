import { describe, expect, it } from "vitest";
import {
  nativeRequiredLegacyPolicy,
  policyCoversKnownPredecessor,
  validPolicyGeneration,
  validNativeRequiredLegacyArchive,
  validNativeRequiredLegacyPolicy,
} from "./native-legacy-policy";
const head = (generation: number) => ({
  generation,
  groupId: "icmls_" + generation.toString(16).repeat(32),
  rosterHash: generation.toString(16).repeat(42) + "A",
});
const first = head(1),
  second = head(2),
  third = head(3);
const marker = {
  policyId: "private-human-v1" as const,
  archiveClosedAt: "2026-12-24T18:00:00.000Z",
  requiredAt: "2026-12-24T18:01:00.000Z",
  legacyUploadDrainUntil: null,
  predecessor: second,
};

describe("immutable predecessor and policy request binding", () => {
  it("requires a real policy marker with canonical dates and exact binding shape", () => {
    expect(validNativeRequiredLegacyArchive(marker)).toBe(true);
    const binding = nativeRequiredLegacyPolicy(marker)!;
    expect(binding).toEqual({
      policyId: marker.policyId,
      archiveClosedAt: marker.archiveClosedAt,
    });
    expect(validNativeRequiredLegacyPolicy(binding)).toBe(true);
    const excessive = { ...binding, requiredAt: marker.requiredAt };
    expect(validNativeRequiredLegacyPolicy(excessive)).toBe(false);
    expect(
      validNativeRequiredLegacyArchive({
        ...marker,
        requiredAt: "2026-12-24T17:59:00.000Z",
      }),
    ).toBe(false);
    expect(
      validNativeRequiredLegacyArchive({
        ...marker,
        archiveClosedAt: "2026-12-24T18:00:00Z",
      }),
    ).toBe(false);
  });
  it("rejects prior selected active, rollback, fake same-scope successor or missing predecessor", () => {
    for (const state of ["pending", "quarantined", "active"] as const)
      expect(validPolicyGeneration(marker, second, first, state)).toBe(false);
    expect(validPolicyGeneration(marker, first, null, "invalidated")).toBe(
      false,
    );
    expect(validPolicyGeneration(marker, null, null, "unrequested")).toBe(
      false,
    );
    expect(
      validPolicyGeneration(
        marker,
        { ...third, groupId: second.groupId },
        second,
        "pending",
      ),
    ).toBe(false);
    expect(
      validPolicyGeneration(
        marker,
        { ...third, rosterHash: second.rosterHash },
        second,
        "active",
      ),
    ).toBe(false);
    expect(validPolicyGeneration(marker, third, first, "active")).toBe(false);
    expect(validPolicyGeneration(marker, second, first, "invalidated")).toBe(
      true,
    );
    expect(validPolicyGeneration(marker, second, first, "unrequested")).toBe(
      true,
    );
    expect(validPolicyGeneration(marker, third, second, "active")).toBe(true);
  });
  it("never omits a pre-policy generation already known locally; new empty groups start without one", () => {
    expect(policyCoversKnownPredecessor(marker, first)).toBe(true);
    expect(policyCoversKnownPredecessor(marker, second)).toBe(true);
    expect(policyCoversKnownPredecessor(marker, third)).toBe(false);
    expect(
      policyCoversKnownPredecessor(marker, {
        ...second,
        groupId: first.groupId,
      }),
    ).toBe(false);
    const empty = { ...marker, predecessor: null };
    expect(policyCoversKnownPredecessor(empty, first)).toBe(false);
    expect(validPolicyGeneration(empty, null, null, "unrequested")).toBe(true);
    expect(validPolicyGeneration(empty, first, null, "pending")).toBe(true);
  });
});
