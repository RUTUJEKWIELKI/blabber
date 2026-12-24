export const conversationIdPattern = /^[A-Za-z0-9_-]{1,255}$/;
export function secureReturnPath(search: string): string {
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
      return "/secure-messages?native=true&devices=true";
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
