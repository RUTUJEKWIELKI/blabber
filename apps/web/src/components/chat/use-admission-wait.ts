import { useEffect, useReducer } from "react";
import { AdmissionWait, admissionDeadline, cooldownNotice } from "@/lib/e2ee/native-admission-cooldown";

// Updates only when the deadline changes or expires. Re-enabling a control
// never retries a write. A subsequent read still goes through the server.
export function useAdmissionWait(error: unknown) {
  const [, update] = useReducer((n: number) => n + 1, 0);
  const quota = error instanceof AdmissionWait ? error.quota :
    error === "dm" || error === "group" || error === "media" ? error : null;
  const until = quota ? Math.max(error instanceof AdmissionWait ? error.until : 0, admissionDeadline(quota)) : 0;
  useEffect(() => {
    if (!quota) return;
    const timeout = until > Date.now() ? window.setTimeout(update, until - Date.now() + 1) : undefined;
    window.addEventListener("storage", update);
    window.addEventListener(cooldownNotice, update);
    return () => {
      clearTimeout(timeout);
      window.removeEventListener("storage", update);
      window.removeEventListener(cooldownNotice, update);
    };
  }, [quota, until]);
  return until > Date.now() ? until : 0;
}
