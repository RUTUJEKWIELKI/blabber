import { Loader2 } from "lucide-react";

import { useI18n } from "@/lib/i18n";

export default function Loader() {
  const { t } = useI18n();
  return (
    <div className="flex min-h-32 items-center justify-center gap-3 py-8 text-muted-foreground" role="status">
      <Loader2 className="size-6 animate-spin text-primary" aria-hidden="true" />
      <span className="text-[15px]">{t("common.checkingSession")}</span>
    </div>
  );
}
