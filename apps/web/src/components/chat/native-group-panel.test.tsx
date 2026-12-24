import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { nativeGroupCopy } from "@/lib/i18n/native-group";
import { NativeGroupPanel } from "./native-group-panel";
const mock=vi.hoisted(()=>({nativeGroup:vi.fn()}));
vi.mock("@/lib/e2ee/native-group",()=>({nativeGroup:mock.nativeGroup}));
vi.mock("./native-history-archive-entry",()=>({NativeHistoryArchiveEntry:()=>null}));
const owner="owner_fixture_a", conversation="group_fixture";
const record=(o:string,d:string)=>({expectedOwnerId:o,deviceId:d.repeat(16)});
const self=record(owner,"a"), secondSelf=record(owner,"b"), thirdSelf=record(owner,"c"), peer=record("owner_fixture_b","d"), third=record("owner_fixture_c","e");
const eligibleMembers=[{ownerId:owner,devices:[self,secondSelf,thirdSelf]},{ownerId:peer.expectedOwnerId,devices:[peer]},{ownerId:third.expectedOwnerId,devices:[third]}];
const head={generation:1,groupId:"icmls_"+"a".repeat(32),rosterHash:"A".repeat(43)};
function snapshot(state:"unrequested"|"pending"="unrequested") {
 return {self,fingerprint:"S".repeat(43),status:{state,restartFrom:state==="pending"?head:null,eligibleMembers,consentedDeviceIds:[],confirmedDeviceIds:[],roster:state==="pending"?[self,peer,third]:[]},peers:[],restartCandidates:[],restartAllowed:true,restartAvailable:true,transitionPending:false,transitionBlocked:false,locallyBlocked:false,messages:[],locallyVerified:false,canSend:false,recoveredPending:false};
}
const fp="F".repeat(42)+"A";
beforeEach(()=>vi.clearAllMocks());
it("requires one or two independently verified devices for every member, not automatic trust",async()=>{
 const user=userEvent.setup();mock.nativeGroup.mockResolvedValue(snapshot());render(<NativeGroupPanel ownerId={owner} conversationId={conversation}/>);
 await user.click(screen.getByRole("button",{name:"Check device and refresh"}));
 const request=await screen.findByRole("button",{name:"Request an encrypted test conversation"});expect(request).toBeDisabled();
 expect(screen.getByRole("checkbox",{name:new RegExp(self.deviceId)})).toBeChecked();
 await user.click(screen.getByRole("checkbox",{name:new RegExp(secondSelf.deviceId)}));
 expect(screen.getByRole("checkbox",{name:new RegExp(thirdSelf.deviceId)})).toBeDisabled();
 await user.click(screen.getByRole("checkbox",{name:peer.deviceId}));
 await user.type(screen.getByLabelText(`${nativeGroupCopy("en").verify}: ${peer.deviceId}`),fp);
 expect(request).toBeDisabled();
 await user.click(screen.getByRole("checkbox",{name:third.deviceId}));
 await user.type(screen.getByLabelText(`${nativeGroupCopy("en").verify}: ${third.deviceId}`),fp);
 expect(request).toBeDisabled();
 await user.type(screen.getByLabelText(`${nativeGroupCopy("en").verify}: ${secondSelf.deviceId}`),fp);
 expect(request).toBeEnabled();
 await user.click(request);
 await waitFor(()=>expect(mock.nativeGroup).toHaveBeenLastCalledWith(owner,conversation,{kind:"request",selectedDeviceIds:[self.deviceId,secondSelf.deviceId,peer.deviceId,third.deviceId],fingerprints:{[secondSelf.deviceId]:fp,[peer.deviceId]:fp,[third.deviceId]:fp},expectedHead:null}));
});
it("requires an exact independent fingerprint for every other selected leaf before consent",async()=>{
 const user=userEvent.setup();mock.nativeGroup.mockResolvedValue(snapshot("pending"));render(<NativeGroupPanel ownerId={owner} conversationId={conversation}/>);
 await user.click(screen.getByRole("button",{name:"Check device and refresh"}));
 const agree=await screen.findByRole("button",{name:"Agree to this encrypted test conversation"});expect(agree).toBeDisabled();
 await user.type(screen.getByLabelText(`${nativeGroupCopy("en").verify}: ${peer.deviceId}`),fp);
 expect(agree).toBeDisabled();
 await user.type(screen.getByLabelText(`${nativeGroupCopy("en").verify}: ${third.deviceId}`),fp);
 await user.click(agree);
 await waitFor(()=>expect(mock.nativeGroup).toHaveBeenLastCalledWith(owner,conversation,{kind:"consent",fingerprints:{[peer.deviceId]:fp,[third.deviceId]:fp},expectedHead:head}));
 expect(screen.queryByRole("button",{name:"Send"})).not.toBeInTheDocument();
});
