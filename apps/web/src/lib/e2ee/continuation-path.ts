export const conversationIdPattern = /^[A-Za-z0-9_-]{1,255}$/;
export function secureReturnPath(search: string): string {
  const params = new URLSearchParams(search);
  const values = params.getAll("conversation");
  const native = params.getAll("native");
  const validConversation =
    values.length === 1 && conversationIdPattern.test(values[0]!);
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
