import { WifiOff } from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";

/** Browser connectivity is advisory, not proof of API health. */
export function OfflineConnectionBanner() {
  const { t } = useI18n();
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, []);
  return <div role="status" className={online ? "sr-only" : "workspace-offline-banner"}>{!online && <><WifiOff size={17} aria-hidden="true"/><span>{t("offline.heading")}</span></>}</div>;
}
