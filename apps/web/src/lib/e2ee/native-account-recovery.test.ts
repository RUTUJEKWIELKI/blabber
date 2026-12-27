import { webcrypto, createPublicKey, verify } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accountRecoveryProof, assertAccountRecoveryCredential, generateAccountRecoveryKey, importAccountRecoveryKey } from "./native-account-recovery";

beforeEach(() => { vi.stubGlobal("crypto", webcrypto); });
afterEach(() => { vi.unstubAllGlobals(); });
const transcript = (c: string) => JSON.stringify(["incommon:native-mls-device:v1", "enroll", "https://example.test", "alice", c, "0123456789abcdef", "account-uuid", "expires", "device-binding", "mls-public"]);
const extract = (b64: string) => Buffer.from(b64, "base64url");
const p256 = {name:"ECDSA",namedCurve:"P-256"};

describe("portable account authorization on this device only", () => {
  it("round-trips the owner-held file, keeping only the public key enumerable, without storage or network", async () => {
    const fetch = vi.fn(), store = vi.fn();
    vi.stubGlobal("fetch", fetch); vi.stubGlobal("localStorage", {setItem:store});
    const { backup, credential } = await generateAccountRecoveryKey();
    expect(backup).toMatch(/^incommon-recovery-v1\.[A-Za-z0-9_-]{87}\.[A-Za-z0-9_-]+$/);
    expect(JSON.stringify(credential)).toBe(JSON.stringify({publicKey:credential.publicKey}));
    expect((await importAccountRecoveryKey(backup + "\r\n")).publicKey).toBe(credential.publicKey);
    expect((await importAccountRecoveryKey(backup + "\n")).publicKey).toBe(credential.publicKey);
    expect(() => assertAccountRecoveryCredential({publicKey:credential.publicKey})).toThrow("NATIVE_RECOVERY_INVALID_KEY");
    expect(fetch).not.toHaveBeenCalled(); expect(store).not.toHaveBeenCalled();
  });

  it("rejects malformed or oversized backups and mismatched pairs without reflecting any private input", async () => {
    const [a,b] = await Promise.all([generateAccountRecoveryKey(),generateAccountRecoveryKey()]);
    const [label,pub,secret] = a.backup.split(".");
    const trailing = Buffer.concat([extract(secret!), Buffer.from([0])]).toString("base64url");
    const cases = [null, "", a.backup+"\n\n", a.backup+" ", " "+a.backup, "x".repeat(513), a.backup+"=",
      [label,pub,trailing].join("."),[label,pub,b.backup.split(".")[2]].join("."),
      [label,pub+"=",secret].join("."),[label,pub,secret!.slice(0,-5)].join("."),
      [label,Buffer.alloc(65,0).toString("base64url"),secret].join("."),a.backup.replace("v1.","v2.")];
    for(const input of cases) await expect(importAccountRecoveryKey(input as string)).rejects.toThrow(/^NATIVE_RECOVERY_INVALID_KEY$/);
  });

  it("produces server-interoperable proof with both independent keys for this challenge only", async () => {
    const {backup,credential} = await generateAccountRecoveryKey();
    const device = await crypto.subtle.generateKey(p256,false,["sign","verify"]);
    const inner = transcript("current-challenge");
    const proof = await accountRecoveryProof(await importAccountRecoveryKey(backup),device.privateKey,new TextEncoder().encode(inner));
    expect(Object.keys(proof).sort()).toEqual(["bindingProof","proof","publicKey"]);
    expect(JSON.stringify(proof)).not.toContain(backup.split(".")[2]);
    const raw=extract(credential.publicKey);
    const rootPub=createPublicKey({format:"jwk",key:{kty:"EC",crv:"P-256",x:raw.subarray(1,33).toString("base64url"),y:raw.subarray(33).toString("base64url")}});
    const boundPub=createPublicKey({format:"jwk",key:await crypto.subtle.exportKey("jwk", device.publicKey)});
    function accepts(pub:ReturnType<typeof createPublicKey>, proofValue:string, ctx:string) {
      return verify("sha256",Buffer.from(JSON.stringify(["incommon:native-account-recovery:v1",ctx,credential.publicKey])),
        {key:pub,dsaEncoding:"ieee-p1363"},extract(proofValue));
    }
    expect(extract(proof.proof)).toHaveLength(64); expect(extract(proof.bindingProof)).toHaveLength(64);
    expect(accepts(rootPub,proof.proof,inner)).toBe(true);
    expect(accepts(boundPub,proof.bindingProof,inner)).toBe(true);
    expect(accepts(boundPub,proof.proof,inner)).toBe(false);
    expect(accepts(rootPub,proof.proof,transcript("another-challenge"))).toBe(false);
    expect(accepts(boundPub,proof.bindingProof,transcript("another-challenge"))).toBe(false);
    await expect(accountRecoveryProof({publicKey:credential.publicKey},device.privateKey,new TextEncoder().encode(inner))).rejects.toThrow("NATIVE_RECOVERY_INVALID_KEY");
  });
});
