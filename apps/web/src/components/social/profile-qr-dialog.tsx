import { Button } from "@blabber/ui/components/button";
import { Input } from "@blabber/ui/components/input";
import { Check, Copy, Lock } from "lucide-react";
import { useMemo, useState } from "react";

import { SimpleDialog } from "@/components/post-extras";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { qrSvg } from "@/lib/qr";

export function ProfileQrDialog({ name, url, hasPublicProfileUrl, onClose }: {
  name: string;
  url: string;
  hasPublicProfileUrl: boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const title = t("social.profileQrTitle", { name });
  const [notice, setNotice] = useState<MessageKey | null>(null);
  const qr = useMemo(() => {
    try {
      return qrSvg(url, title);
    } catch {
      return null;
    }
  }, [url, title]);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url);
      setNotice("share.linkCopied");
    } catch {
      setNotice("share.couldNotCopy");
    }
  }

  return (
    <SimpleDialog open title={title} onClose={onClose}>
      <section className="space-y-3">
        {qr && (
          <figure
            className="mx-auto w-48 max-w-full rounded-xl bg-white p-3 text-black [&>svg]:h-auto [&>svg]:w-full"
            // qrSvg generates the markup locally from the same link shown below.
            dangerouslySetInnerHTML={{ __html: qr }}
          />
        )}
        {qr && <p className="text-center text-sm text-muted-foreground">{t("social.profileQrHint")}</p>}
        {!hasPublicProfileUrl && (
          <p role="note" className="flex items-start gap-2 text-sm text-muted-foreground">
            <Lock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            {t("share.privateNote")}
          </p>
        )}
        <Input aria-label={t("share.linkLabel")} className="min-w-0" dir="ltr" readOnly value={url}
          onFocus={(event) => event.target.select()} />
        <Button type="button" variant="outline" className="w-full" onClick={() => void copyLink()}>
          {notice === "share.linkCopied" ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          {t("share.copyLink")}
        </Button>
        <p role="status" className={notice ? "text-center text-sm text-muted-foreground" : "sr-only"}>
          {notice ? t(notice) : ""}
        </p>
      </section>
    </SimpleDialog>
  );
}
