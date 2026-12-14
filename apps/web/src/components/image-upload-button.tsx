import { buttonVariants } from "@blabber/ui/components/button";
import { cn } from "@blabber/ui/lib/utils";
import { ImagePlus, LoaderCircle } from "lucide-react";

import { useI18n } from "@/lib/i18n";
import { IMAGE_ACCEPT } from "@/lib/upload";

/**
 * File picker styled as a button. The real input stays keyboard
 * reachable (sr-only, not display:none) and the label shows the focus
 * ring via focus-within, so Tab + Enter/Space opens the picker.
 */
export function ImageUploadButton({
  label,
  uploading = false,
  disabled = false,
  onFile,
  className,
}: {
  /** Visible text; also the input's accessible name. */
  label: string;
  uploading?: boolean;
  disabled?: boolean;
  onFile: (file: File) => void;
  className?: string;
}) {
  const { t } = useI18n();
  const busy = uploading || disabled;
  return (
    <label
      aria-busy={uploading || undefined}
      className={cn(
        buttonVariants({ variant: "outline", size: "sm" }),
        "min-h-11 cursor-pointer rounded-full border-primary/30 bg-transparent px-4 font-semibold text-primary-text hover:bg-primary/10 hover:text-primary-text focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60",
        className,
      )}
    >
      {uploading ? (
        <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
      ) : (
        <ImagePlus className="size-[18px]" aria-hidden="true" />
      )}
      {uploading ? t("upload.uploading") : label}
      <input
        type="file"
        accept={IMAGE_ACCEPT}
        aria-label={label}
        disabled={busy}
        className="sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) onFile(file);
        }}
      />
    </label>
  );
}
