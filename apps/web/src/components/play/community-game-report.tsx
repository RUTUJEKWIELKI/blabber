import { Button } from "@blabber/ui/components/button";
import { ModalOverlay } from "@blabber/ui/components/overlay";
import { useMutation } from "@tanstack/react-query";
import { Flag } from "lucide-react";
import { useId, useState } from "react";

import { useI18n } from "@/lib/i18n";
import { gameReportCopy, gameReportReasons, type GameReportReason } from "@/lib/i18n/community-game-reports";
import { trpcClient } from "@/utils/trpc";

export function CommunityGameReport({ id, title }: { id: string; title: string }) {
  const { t, tError, language } = useI18n();
  const copy = gameReportCopy(language, t("extras.reasonSpam"), t("extras.reasonOther"));
  const heading = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<GameReportReason | null>(null);
  const report = useMutation({
    mutationFn: (selected: GameReportReason) => trpcClient.communityGameReports.submit.mutate({ id, reason: selected }),
    retry: false,
    onSuccess: () => setOpen(false),
  });

  return <div className="min-w-0">
    {report.isSuccess ? <p role="status" className="text-sm text-muted-foreground">{t("extras.reportSent")}</p> :
      <Button type="button" size="sm" variant="ghost" aria-haspopup="dialog" aria-label={`${copy.reportGame}: ${title}`}
        onClick={() => { report.reset(); setReason(null); setOpen(true); }}>
        <Flag aria-hidden="true" />{copy.reportGame}
      </Button>}
    <ModalOverlay open={open} onClose={() => { if (!report.isPending) setOpen(false); }} aria-labelledby={heading} sheet
      className="grid w-full max-w-sm gap-4 rounded-panel border border-border bg-card p-5 text-foreground">
      <h2 id={heading} className="break-words text-lg font-semibold">{copy.reportGame}: <bdi>{title}</bdi></h2>
      <fieldset disabled={report.isPending} className="grid gap-1">
        <legend className="mb-1 text-sm font-medium">{t("extras.reason")}</legend>
        {gameReportReasons.map(value => <label key={value} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-control border border-border px-3 text-sm">
          <input type="radio" name={heading} checked={value === reason} onChange={() => setReason(value)} />{copy.reasons[value]}
        </label>)}
      </fieldset>
      {report.isError && <p role="alert" className="text-sm text-destructive">{tError(report.error)}</p>}
      <footer className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" data-overlay-autofocus disabled={report.isPending} onClick={() => setOpen(false)}>{t("common.cancel")}</Button>
        <Button type="button" disabled={!reason || report.isPending} onClick={() => { if (reason && !report.isPending) report.mutate(reason); }}>
          {report.isPending ? t("extras.sending") : t("extras.sendReport")}
        </Button>
      </footer>
    </ModalOverlay>
  </div>;
}
