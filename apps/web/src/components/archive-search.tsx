import { IconButton } from "@blabber/ui/components/button";
import { Search, X } from "lucide-react";
import type { Ref } from "react";

export function ArchiveSearch({ label, clearLabel, value, onChange, onClear, inputRef }: {
  label: string;
  clearLabel: string;
  value: string;
  onChange: (value: string) => void;
  onClear: () => void;
  inputRef: Ref<HTMLInputElement>;
}) {
  return (
    <div role="search" aria-label={label} className="mt-3 grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded-xl border border-border bg-card ps-3 pe-0.5 focus-within:border-primary has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-ring">
      <Search aria-hidden="true" className="size-4 text-muted-foreground" />
      <input
        ref={inputRef}
        type="search"
        autoComplete="off"
        value={value}
        maxLength={100}
        aria-label={label}
        placeholder={label}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (value && event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onClear();
          }
        }}
        className="min-h-12 w-full min-w-0 bg-transparent text-base placeholder:text-muted-foreground focus-visible:shadow-none focus-visible:outline-none [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <IconButton
          label={clearLabel}
          variant="ghost"
          className="rounded-[10px] text-muted-foreground"
          onClick={onClear}
        >
          <X className="size-4" aria-hidden="true" />
        </IconButton>
      )}
    </div>
  );
}
