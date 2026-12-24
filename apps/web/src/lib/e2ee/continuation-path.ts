export const conversationIdPattern = /^[A-Za-z0-9_-]{1,255}$/;
export function secureReturnPath(search: string):string {
  const values = new URLSearchParams(search).getAll("conversation");
  return values.length===1 && conversationIdPattern.test(values[0]!)
    ? "/secure-messages?" + new URLSearchParams({conversation:values[0]!})
    : values.length ? "/secure-messages?conversation=" : "/secure-messages";
}
