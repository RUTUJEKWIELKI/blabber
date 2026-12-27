import { ENCRYPTION_SETTINGS_PATH, LEGACY_DEVICE_PATH, isLegacyDeviceSelector } from "./secure-paths";

export const conversationIdPattern = /^[A-Za-z0-9_-]{1,255}$/;
export function nativeThreadPath(conversationId: string): string {
  if (!conversationIdPattern.test(conversationId)) return "/secure-messages?native=invalid";
  return "/secure-messages?"+new URLSearchParams({conversation:conversationId,native:"true",thread:"true"});
}
/** undefined: selector absent; null: explicitly requested but invalid; ID:
 * one exact canonical selector. No secure route fallback for malformed intent. */
export function readNativeThreadSelector(search: string): string | null | undefined {
  const params = new URLSearchParams(search);
  const threads = params.getAll("thread"), ids = params.getAll("conversation"), native=params.getAll("native");
  if (!threads.length) return undefined;
  return threads.length===1 && threads[0]==="true" && native.length===1 && native[0]==="true" &&
    ids.length===1 && conversationIdPattern.test(ids[0]!) && !params.has("devices") && !params.has("group") ? ids[0]! : null;
}
export function secureReturnPath(search: string, accountSettings = import.meta.env.VITE_E2EE_NATIVE_MLS_PRODUCTION_DM_PILOT === "true"): string {
  const thread=readNativeThreadSelector(search);
  if (thread !== undefined) return thread === null ? "/secure-messages?native=invalid" : nativeThreadPath(thread);
  const params = new URLSearchParams(search);
  const values = params.getAll("conversation");
  const native = params.getAll("native");
  const validConversation =
    values.length === 1 && conversationIdPattern.test(values[0]!);
  const devices = params.getAll("devices");
  const groups = params.getAll("group");
  const nativeValid = native.length === 1 && native[0] === "true";
  if (devices.length || groups.length) {
    if (nativeValid && devices.length === 1 && devices[0] === "true" && groups.length === 0 && values.length === 0)
      return accountSettings ? (isLegacyDeviceSelector(search) ? ENCRYPTION_SETTINGS_PATH : "/secure-messages?native=invalid") : LEGACY_DEVICE_PATH;
    if (nativeValid && groups.length === 1 && groups[0] === "true" && devices.length === 0 && validConversation)
      return "/secure-messages?" + new URLSearchParams({ conversation: values[0]!, native: "true", group: "true" });
    return "/secure-messages?native=invalid";
  }
  // Preserve native intent even if its selector/target is malformed: the
  // native gate then denies it. Never silently land in the Matrix inbox.
  if (native.length)
    return (
      "/secure-messages?" +
      new URLSearchParams({
        conversation: validConversation ? values[0]! : "",
        native:
          native.length === 1 && native[0] === "true" ? "true" : "invalid",
      })
    );
  return validConversation
    ? "/secure-messages?" + new URLSearchParams({ conversation: values[0]! })
    : values.length
      ? "/secure-messages?conversation="
      : "/secure-messages";
}
