import { afterEach, expect, it, vi } from "vitest";
afterEach(() => {vi.unstubAllEnvs();vi.resetModules();});
it("requires server-side native creation even when runtime flags are incomplete",async()=>{
  vi.stubEnv("VITE_E2EE_NATIVE_MLS_REQUIRED_PILOT","true");
  vi.stubEnv("VITE_E2EE_ACCOUNT_ENABLED","true");
  vi.stubEnv("VITE_E2EE_NATIVE_MLS_GROUP_PILOT","false");
  const { nativeRequiredCreationInput, beginPrivateConversation }=await import("./private-entry");
  expect(nativeRequiredCreationInput()).toEqual({requireNative:true});
  const canonical=vi.fn(),matrix=vi.fn();
  beginPrivateConversation(canonical,matrix);
  expect(canonical).toHaveBeenCalledOnce();expect(matrix).not.toHaveBeenCalled();
});
it("does not add a native creation parameter or replace the existing entry when OFF",async()=>{
  vi.stubEnv("VITE_E2EE_NATIVE_MLS_REQUIRED_PILOT","false");
  vi.stubEnv("VITE_E2EE_ACCOUNT_ENABLED","true");
  vi.stubEnv("VITE_E2EE_CONVERSATION_CUTOVER_ENABLED","false");
  const { nativeRequiredCreationInput,beginPrivateConversation }=await import("./private-entry");
  expect(nativeRequiredCreationInput()).toEqual({});
  const canonical=vi.fn(),matrix=vi.fn();beginPrivateConversation(canonical,matrix);
  expect(canonical).not.toHaveBeenCalled();expect(matrix).toHaveBeenCalledWith("/secure-messages");
});
