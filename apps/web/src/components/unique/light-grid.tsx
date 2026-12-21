import { Button } from "@blabber/ui/components/button";
import { ModalOverlay } from "@blabber/ui/components/overlay";
import { Circle, CircleDot, Grid3X3 } from "lucide-react";
import { useId, useRef, useState } from "react";

import { panelCls } from "@/components/extras/shared";
import { useI18n } from "@/lib/i18n";
import { puzzleCopy } from "@/lib/i18n/light-grid";
import { LIGHT_GRID_START, SIDE, TILE_COUNT, selectLight } from "@/lib/light-grid";

const tiles = Array.from({ length: TILE_COUNT }, (_, index) => index);
const tileClass = "flex aspect-square min-h-11 items-center justify-center rounded-xl border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

export function LightGrid() {
  const { language, t } = useI18n();
  const copy = puzzleCopy(language);
  const id = useId();
  const [open, setOpen] = useState(false);
  const [round, setRound] = useState(LIGHT_GRID_START);
  const [dialog, show] = useState<"rules" | "result" | null>(null);
  const [copyStatus, setCopyStatus] = useState<"copied" | "failed" | null>(null);
  const resultRef = useRef<HTMLTextAreaElement>(null);
  const solved = round.lights === 0;
  const result = copy.shareText(round.moves);

  async function copyResult() {
    try {
      await navigator.clipboard.writeText(result);
      setCopyStatus("copied");
    } catch {
      resultRef.current?.focus();
      resultRef.current?.select();
      setCopyStatus("failed");
    }
  }

  return (
    <section className={`${panelCls} mt-6`} aria-labelledby={`${id}-title`}>
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <section className="min-w-0 flex-1 basis-44">
          <h2 id={`${id}-title`} className="flex items-center gap-2 text-base font-semibold">
            <Grid3X3 className="size-4 shrink-0 text-primary-text" aria-hidden="true" />
            {copy.title}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">{copy.intro}</p>
        </section>
        <Button type="button" variant="outline" size="sm" className="min-h-11" aria-expanded={open} aria-controls={`${id}-board`} onClick={() => setOpen(!open)}>
          {open ? t("common.close") : copy.play}
        </Button>
      </header>
      <section id={`${id}-board`} hidden={!open} className="mt-4 border-t border-border pt-4" aria-label={copy.title}>
        <section className="grid max-w-48 grid-cols-3 gap-2" aria-label={copy.rules}>
          {tiles.map((index) => {
            const lit = (round.lights & (1 << index)) !== 0;
            const Icon = lit ? CircleDot : Circle;
            return (
              <button
                key={index}
                type="button"
                aria-label={copy.tile(index)}
                aria-pressed={lit}
                aria-disabled={solved || undefined}
                className={`${tileClass} ${lit ? "border-primary bg-accent text-primary-text" : "border-border bg-muted/40 text-muted-foreground"}`}
                onClick={() => setRound((previous) => selectLight(previous, index))}
              >
                <Icon className="size-5" aria-hidden="true" />
              </button>
            );
          })}
        </section>
        <p role="status" className="mt-3 text-sm text-muted-foreground">
          {solved ? `${copy.result} · ${copy.moves(round.moves)}` : copy.moves(round.moves)}
        </p>
        <footer className="mt-2 flex flex-wrap gap-1">
          {solved && (
            <Button type="button" size="sm" variant="outline" className="min-h-11" onClick={() => { setCopyStatus(null); show("result"); }}>
              {copy.result}
            </Button>
          )}
          <Button type="button" variant="ghost" size="sm" className="min-h-11" onClick={() => show("rules")}>
            {copy.rulesTitle}
          </Button>
          <Button type="button" variant="ghost" size="sm" className="min-h-11" disabled={round.moves === 0} onClick={() => setRound(LIGHT_GRID_START)}>
            {copy.reset}
          </Button>
        </footer>
      </section>
      <ModalOverlay open={dialog !== null} onClose={() => show(null)} aria-labelledby={`${id}-dialog`} className="max-w-sm rounded-2xl border border-border bg-card shadow-lg">
        <section className="space-y-3 overflow-y-auto p-4">
          <h3 id={`${id}-dialog`} className="text-base font-semibold">{dialog === "rules" ? copy.rulesTitle : copy.result}</h3>
          {dialog === "rules" ? (
            <p className="text-sm text-muted-foreground">{copy.rules}</p>
          ) : (
            <>
              <textarea ref={resultRef} aria-label={copy.result} readOnly rows={3} value={result} className="w-full resize-none rounded-lg border border-border bg-muted/40 p-2 text-sm" />
              <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => void copyResult()}>
                {copy.copy}
              </Button>
              {copyStatus && <p role="status" className="text-sm text-muted-foreground">{copyStatus === "copied" ? copy.copied : copy.copyFailed}</p>}
            </>
          )}
          <Button type="button" variant="ghost" size="sm" className="min-h-11" data-overlay-autofocus="" onClick={() => show(null)}>
            {t("common.close")}
          </Button>
        </section>
      </ModalOverlay>
    </section>
  );
}
