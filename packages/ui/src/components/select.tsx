"use client";

import { CheckIcon, ChevronDownIcon } from "lucide-react";
import * as React from "react";

import { AnchoredOverlay } from "@blabber/ui/components/overlay";
import { cn } from "@blabber/ui/lib/utils";

/**
 * Custom select built on the overlay system (AnchoredOverlay), not the
 * native <select>: the OS dropdown ignores the app theme (light list in
 * dark mode), cannot be styled, and paints outside the layer scale.
 * This one portals to <body> (or the fullscreen element), flips/shifts
 * inside the viewport, registers in the shared overlay stack so it
 * always paints above sticky bars and above the modal it was opened
 * from, and follows light/dark through popover tokens.
 *
 * Drop-in for the native element it replaces: `value`/`defaultValue`,
 * `onChange` receiving `{ target: { value, name } }`, and <option>
 * children (or an `options` array). Keyboard: Arrow keys / Enter /
 * Space open, arrows + Home/End move, Enter/Space picks, Escape
 * closes only the list, typing jumps to matching options.
 */

export type SelectOption = {
  value: string;
  label: React.ReactNode;
  disabled?: boolean;
};

export type SelectChangeEvent = {
  target: { value: string; name?: string };
  currentTarget: { value: string; name?: string };
};

export type SelectProps = {
  value?: string | number;
  defaultValue?: string | number;
  onChange?: (event: SelectChangeEvent) => void;
  onValueChange?: (value: string) => void;
  options?: SelectOption[];
  children?: React.ReactNode;
  id?: string;
  name?: string;
  disabled?: boolean;
  required?: boolean;
  placeholder?: string;
  className?: string;
  onBlur?: React.FocusEventHandler<HTMLButtonElement>;
  onFocus?: React.FocusEventHandler<HTMLButtonElement>;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-invalid"?: boolean | "true" | "false";
  "aria-describedby"?: string;
};

function optionsFromChildren(children: React.ReactNode): SelectOption[] {
  const options: SelectOption[] = [];
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;
    const props = child.props as {
      value?: string | number;
      disabled?: boolean;
      label?: string;
      children?: React.ReactNode;
    };
    if (child.type === "optgroup") {
      options.push(...optionsFromChildren(props.children));
      return;
    }
    if (child.type !== "option") return;
    const label = props.label ?? props.children;
    options.push({
      value: String(props.value ?? (typeof label === "string" ? label : "")),
      label,
      disabled: props.disabled,
    });
  });
  return options;
}

function Select({
  value,
  defaultValue,
  onChange,
  onValueChange,
  options: optionsProp,
  children,
  id,
  name,
  disabled = false,
  required = false,
  placeholder,
  className,
  onBlur,
  onFocus,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  "aria-invalid": ariaInvalid,
  "aria-describedby": ariaDescribedBy,
}: SelectProps) {
  const [open, setOpen] = React.useState(false);
  const [uncontrolled, setUncontrolled] = React.useState<string | undefined>(
    defaultValue === undefined ? undefined : String(defaultValue),
  );
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const typeahead = React.useRef<{ text: string; at: number }>({ text: "", at: 0 });
  const listId = React.useId();

  const options = React.useMemo(
    () => optionsProp ?? optionsFromChildren(children),
    [optionsProp, children],
  );
  const current = value === undefined ? uncontrolled : String(value);
  const selected =
    options.find((option) => option.value === current) ??
    (current === undefined ? options[0] : undefined);

  function pick(option: SelectOption) {
    if (option.disabled) return;
    if (value === undefined) setUncontrolled(option.value);
    setOpen(false);
    onValueChange?.(option.value);
    onChange?.({
      target: { value: option.value, name },
      currentTarget: { value: option.value, name },
    });
  }

  function onTriggerKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
    if (disabled) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
    }
  }

  // Typeahead inside the open list: focus the next option whose label
  // starts with the typed prefix (native-select behaviour).
  function onListKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Enter" || event.key === " ") {
      const target = event.target as HTMLElement;
      if (target.getAttribute("role") === "option") {
        event.preventDefault();
        target.click();
      }
      return;
    }
    if (event.key.length !== 1 || event.metaKey || event.ctrlKey || event.altKey) return;
    const now = Date.now();
    const buffer =
      now - typeahead.current.at > 600 ? event.key : typeahead.current.text + event.key;
    typeahead.current = { text: buffer, at: now };
    const items = [
      ...(event.currentTarget.querySelectorAll<HTMLElement>(
        "[data-overlay-item]:not([disabled])",
      ) ?? []),
    ];
    const start = items.indexOf(document.activeElement as HTMLElement);
    const ordered = [...items.slice(start + 1), ...items.slice(0, start + 1)];
    const match = ordered.find((item) =>
      item.textContent?.trim().toLowerCase().startsWith(buffer.toLowerCase()),
    );
    if (match) {
      event.preventDefault();
      match.focus({ preventScroll: true });
      match.scrollIntoView?.({ block: "nearest" });
    }
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        id={id}
        data-slot="select"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-invalid={ariaInvalid}
        aria-describedby={ariaDescribedBy}
        aria-required={required || undefined}
        disabled={disabled}
        onClick={() => setOpen((was) => !was)}
        onKeyDown={onTriggerKeyDown}
        onBlur={onBlur}
        onFocus={onFocus}
        className={cn(
          "flex min-h-11 w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-(--radius-control) border border-input bg-card py-2 pr-3 pl-3.5 text-left text-base text-foreground transition-[border-color,box-shadow,background-color] duration-(--duration-fast) motion-reduce:transition-none outline-none hover:bg-muted focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15 focus-visible:outline-none disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground aria-invalid:border-destructive aria-invalid:ring-1 aria-invalid:ring-destructive/20 md:text-body dark:aria-invalid:ring-destructive/40",
          className,
        )}
      >
        <span className={cn("min-w-0 flex-1 truncate", !selected && "text-muted-foreground")}>
          {selected ? selected.label : (placeholder ?? "")}
        </span>
        <ChevronDownIcon
          aria-hidden="true"
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform duration-(--duration-fast) motion-reduce:transition-none",
            open && "rotate-180",
          )}
        />
      </button>
      {name ? <input type="hidden" name={name} value={selected?.value ?? ""} /> : null}
      <AnchoredOverlay
        open={open && !disabled}
        onClose={() => setOpen(false)}
        anchor={triggerRef}
        side="bottom"
        align="start"
        matchAnchorWidth
        role="listbox"
        id={listId}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        autoFocus
        className="min-w-40 rounded-(--radius-popover) border border-border bg-popover p-1 text-popover-foreground shadow-(--shadow-popover)"
      >
        <div onKeyDown={onListKeyDown}>
          {options.map((option) => {
            const isSelected = selected?.value === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                disabled={option.disabled}
                data-overlay-item=""
                data-overlay-autofocus={isSelected ? "" : undefined}
                onClick={() => pick(option)}
                className={cn(
                  "flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-[8px] px-2.5 text-left text-base text-popover-foreground transition-colors outline-none hover:bg-accent focus-visible:bg-accent disabled:cursor-not-allowed disabled:text-muted-foreground md:text-body",
                  isSelected && "font-semibold",
                )}
              >
                <span className="min-w-0 flex-1 truncate">{option.label}</span>
                {isSelected ? (
                  <CheckIcon aria-hidden="true" className="size-4 shrink-0 text-primary-text" />
                ) : null}
              </button>
            );
          })}
        </div>
      </AnchoredOverlay>
    </>
  );
}

export { Select };
