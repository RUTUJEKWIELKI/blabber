import {describe,expect,it} from "vitest";
import {declaredThreadTransport,retainThreadTransport,canShowNativeLegacyArchive,parseStoredThreadTransport,threadTransportStorageKey,readStoredThreadTransport,readWritableThreadTransport,storeClosedThreadTransport} from "./native-thread-transport";
const owner="fixture-owner",conversation="fixture-thread";
const memory=()=>{const values=new Map<string,string>();return {values,getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value);},removeItem:(key:string)=>{values.delete(key);}};};
describe("ordinary thread transport fence",()=>{
 it("recognizes only an explicit closed native or Matrix discriminator",()=>{
  expect(declaredThreadTransport({transport:"legacy",plaintextWritesClosed:false})).toBe("legacy");
  expect(declaredThreadTransport({transport:"native",plaintextWritesClosed:true})).toBe("native");
  expect(declaredThreadTransport({transport:"native-required",plaintextWritesClosed:true})).toBe("native-required");
  expect(declaredThreadTransport({transport:"matrix",plaintextWritesClosed:true})).toBe("matrix");
  for(const marker of [{transport:"legacy",plaintextWritesClosed:true},{plaintextWritesClosed:true},{transport:"native",plaintextWritesClosed:false},{transport:"matrix"},{transport:"future"}])expect(declaredThreadTransport(marker)).toBe("closed-unknown");
 });
 it("keeps closure after stale open data and quarantines mutually contradictory transport markers",()=>{
  expect(retainThreadTransport("native","legacy")).toBe("native");
  expect(retainThreadTransport("matrix","legacy")).toBe("matrix");
  expect(retainThreadTransport("native","closed-unknown")).toBe("native");
  expect(retainThreadTransport("closed-unknown","native")).toBe("native");
  expect(retainThreadTransport("native","matrix")).toBe("closed-conflict");
  expect(retainThreadTransport("native-required","legacy")).toBe("native-required");
  expect(retainThreadTransport("native-required","native")).toBe("closed-conflict");
  expect(retainThreadTransport("native-required","matrix")).toBe("closed-conflict");
  expect(retainThreadTransport("closed-conflict","native")).toBe("closed-conflict");
 });
 it("requires fresh exact native closure and explicit server ACL for the legacy archive",()=>{
  const allowed={transport:"native",plaintextWritesClosed:true,legacyArchiveVisible:true};
  expect(canShowNativeLegacyArchive("native",allowed)).toBe(true);
  expect(canShowNativeLegacyArchive("native",{...allowed,legacyArchiveVisible:false})).toBe(false);
  expect(canShowNativeLegacyArchive("native",{...allowed,transport:"legacy"})).toBe(false);
  expect(canShowNativeLegacyArchive("native",{...allowed,plaintextWritesClosed:false})).toBe(false);
  expect(canShowNativeLegacyArchive("closed-conflict",allowed)).toBe(false);
  expect(canShowNativeLegacyArchive("native-required",{...allowed,transport:"native-required"})).toBe(false);
 });
 it("persists only immutable non-secret closure by exact account/thread and survives a reload",()=>{
  const storage=memory();
  expect(readWritableThreadTransport(owner,conversation,storage)).toBe("legacy");expect(storage.values.size).toBe(0);
  expect(storeClosedThreadTransport(owner,conversation,"native",storage)).toBe("native");
  expect(storage.values.get(threadTransportStorageKey(owner,conversation))).toBe("native");
  expect(readStoredThreadTransport(owner,conversation,storage)).toBe("native");
  expect(storeClosedThreadTransport(owner,conversation,"legacy",storage)).toBe("native");
  expect(readStoredThreadTransport("other-owner",conversation,storage)).toBe("legacy");
  expect(readStoredThreadTransport(owner,"other-thread",storage)).toBe("legacy");
  expect(storeClosedThreadTransport(owner,conversation,"matrix",storage)).toBe("closed-conflict");
 });
 it("keeps required-only transport across reload and never upgrades the marker into historic archive",()=>{
 const storage=memory();
 expect(storeClosedThreadTransport(owner,conversation,"native-required",storage)).toBe("native-required");
 expect(readWritableThreadTransport(owner,conversation,storage)).toBe("native-required");
 expect(storeClosedThreadTransport(owner,conversation,"legacy",storage)).toBe("native-required");
 expect(storeClosedThreadTransport(owner,conversation,"native",storage)).toBe("closed-conflict");
 });
 it("freezes before the conversation marker and never falls back to ordinary after reload",()=>{
  const storage=memory(), gap={transport:"native-policy-required",nativePolicyConverted:false,plaintextWritesClosed:false,legacyArchiveVisible:true};
  const converted={...gap,nativePolicyConverted:true,plaintextWritesClosed:true};
  expect(declaredThreadTransport(gap)).toBe("native-policy-required");
  expect(declaredThreadTransport(converted)).toBe("native-policy-required");
  expect(storeClosedThreadTransport(owner,conversation,declaredThreadTransport(gap),storage)).toBe("native-policy-required");
  expect(readWritableThreadTransport(owner,conversation,storage)).toBe("native-policy-required");
  expect(storeClosedThreadTransport(owner,conversation,"legacy",storage)).toBe("native-policy-required");
  expect(canShowNativeLegacyArchive("native-policy-required",gap)).toBe(false);
  expect(canShowNativeLegacyArchive("native-policy-required",converted)).toBe(true);
  expect(canShowNativeLegacyArchive("native-policy-required",{...converted,plaintextWritesClosed:false})).toBe(false);
  expect(canShowNativeLegacyArchive("native-policy-required",{...converted,legacyArchiveVisible:false})).toBe(false);
  expect(retainThreadTransport("native-policy-required","native-required")).toBe("closed-conflict");
  expect(retainThreadTransport("native-policy-required","native")).toBe("closed-conflict");
  expect(retainThreadTransport("native-policy-required","matrix")).toBe("closed-conflict");
 });
 it("fails closed on unavailable storage, failed writes or malformed persisted values",()=>{
  const inaccessible={getItem:()=>{throw Error("denied");},setItem:()=>{throw Error("denied");},removeItem:()=>{throw Error("denied");}};
  expect(readStoredThreadTransport(owner,conversation,inaccessible)).toBe("closed-conflict");
  const quota={getItem:()=>null,setItem:()=>{throw Error("quota");},removeItem:()=>undefined};
  expect(readWritableThreadTransport(owner,conversation,quota)).toBe("closed-conflict");
  expect(storeClosedThreadTransport(owner,conversation,"native",quota)).toBe("closed-conflict");
  expect(parseStoredThreadTransport("legacy")).toBe("closed-conflict");
  expect(parseStoredThreadTransport("manipulated")).toBe("closed-conflict");
 });
});
