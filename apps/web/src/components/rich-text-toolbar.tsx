import {
  Bold,
  Code,
  Ellipsis,
  EyeOff,
  Italic,
  Link2,
  List,
  ListOrdered,
  Maximize,
  Minimize,
  Quote,
  Redo2,
  SquareCode,
  Strikethrough,
  Underline,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";

import { cn } from "@blabber/ui/lib/utils";
import { useI18n, type MessageKey } from "@/lib/i18n";
import {
  applyRichFormat,
  EMPTY_HISTORY,
  pushHistory,
  redoHistory,
  undoHistory,
  type EditorHistory,
  type HistoryEntry,
  type RichFormat,
} from "@/lib/rich-text/editor";

/**
 * Editor state shared by every rich-text editor (post composer, post
 * edit, chat composer, message edit, channel comments, bio): toolbar
 * formatting with cursor/selection handling, toggle-off, and undo/redo
 * history covering both toolbar actions and typing (coalesced).
 *
 * Keyboard shortcuts are handled in `handleKeyDown`, which editors attach
 * to their textarea only — Ctrl/Cmd+B/I/U/Z never fire outside an editor.
 */
export function useRichTextEditor({
  value,
  onChange,
  textareaRef,
}: {
  value: string;
  onChange: (value: string) => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const { t } = useI18n();
  const [history, setHistory] = useState<EditorHistory>(EMPTY_HISTORY);
  const historyRef = useRef(history);
  historyRef.current = history;
  const valueRef = useRef(value);
  valueRef.current = value;
  const lastTypingPushRef = useRef(0);

  const pendingEdit = useRef<HistoryEntry | null>(null);
  const commitEdit = useCallback((entry: HistoryEntry) => {
    pendingEdit.current = entry;
    lastTypingPushRef.current = 0;
    onChange(entry.value);
  }, [onChange]);

  // Restore a toolbar edit in the same commit, before a second tap or
  // keystroke. A delayed animation frame could overwrite a newer selection.
  useLayoutEffect(() => {
    const entry = pendingEdit.current;
    pendingEdit.current = null;
    const textarea = textareaRef.current;
    if (!entry || !textarea || textarea.value !== entry.value) return;
    textarea.focus({ preventScroll: true });
    try {
      textarea.setSelectionRange(entry.selectionStart, entry.selectionEnd);
    } catch {
      // Some mobile browsers don't support setting a range. Keep the edit.
    }
  }, [history, textareaRef, value]);

  const currentEntry = useCallback((): HistoryEntry => {
    const textarea = textareaRef.current;
    return {
      value: valueRef.current,
      selectionStart: textarea?.selectionStart ?? valueRef.current.length,
      selectionEnd: textarea?.selectionEnd ?? valueRef.current.length,
    };
  }, [textareaRef]);

  const applyFormat = useCallback(
    (format: RichFormat) => {
      const entry = currentEntry();
      const result = applyRichFormat(entry.value, entry.selectionStart, entry.selectionEnd, format, {
        linkPlaceholder: t("format.linkText"),
      });
      if (result.value === entry.value) return;
      setHistory((h) => pushHistory(h, entry));
      commitEdit(result);
    },
    [commitEdit, currentEntry, t],
  );

  const undo = useCallback(() => {
    const result = undoHistory(historyRef.current, currentEntry());
    if (!result) return;
    setHistory(result.history);
    commitEdit(result.entry);
  }, [commitEdit, currentEntry]);

  const redo = useCallback(() => {
    const result = redoHistory(historyRef.current, currentEntry());
    if (!result) return;
    setHistory(result.history);
    commitEdit(result.entry);
  }, [commitEdit, currentEntry]);

  /**
   * Wrap the textarea's onChange: records coalesced typing history
   * (one undo step per burst, not per keystroke), then forwards.
   */
  const onValueChange = useCallback(
    (next: string) => {
      pendingEdit.current = null;
      const now = Date.now();
      const previous = valueRef.current;
      if (next !== previous && (now - lastTypingPushRef.current > 900 || Math.abs(next.length - previous.length) > 1)) {
        setHistory((h) =>
          pushHistory(h, {
            value: previous,
            selectionStart: textareaRef.current?.selectionStart ?? previous.length,
            selectionEnd: textareaRef.current?.selectionEnd ?? previous.length,
          }),
        );
        lastTypingPushRef.current = now;
      }
      onChange(next);
    },
    [onChange, textareaRef],
  );

  const resetHistory = useCallback(() => {
    pendingEdit.current = null;
    setHistory(EMPTY_HISTORY);
    lastTypingPushRef.current = 0;
  }, []);

  /** Returns true when the shortcut was handled. Attach to the textarea. */
  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
      if (event.nativeEvent.isComposing || !(event.ctrlKey || event.metaKey) || event.altKey) return false;
      const key = event.key.toLowerCase();
      const format: RichFormat | null =
        key === "b" ? "bold" : key === "i" ? "italic" : key === "u" ? "underline" : null;
      if (format) {
        event.preventDefault();
        applyFormat(format);
        return true;
      }
      if (key === "z" && !event.shiftKey) {
        event.preventDefault();
        undo();
        return true;
      }
      if ((key === "z" && event.shiftKey) || key === "y") {
        event.preventDefault();
        redo();
        return true;
      }
      return false;
    },
    [applyFormat, redo, undo],
  );

  return {
    applyFormat,
    undo,
    redo,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    onValueChange,
    resetHistory,
    handleKeyDown,
  };
}

export type RichTextEditor = ReturnType<typeof useRichTextEditor>;

const GROUPS: Array<Array<{ format: RichFormat; icon: LucideIcon; labelKey: MessageKey }>> = [
  [
    { format: "bold", icon: Bold, labelKey: "format.bold" },
    { format: "italic", icon: Italic, labelKey: "format.italic" },
    { format: "underline", icon: Underline, labelKey: "format.underline" },
    { format: "strike", icon: Strikethrough, labelKey: "format.strikethrough" },
  ],
  [
    { format: "spoiler", icon: EyeOff, labelKey: "format.spoiler" },
    { format: "code", icon: Code, labelKey: "format.code" },
    { format: "codeBlock", icon: SquareCode, labelKey: "format.codeBlock" },
  ],
  [
    { format: "quote", icon: Quote, labelKey: "format.quote" },
    { format: "bulletList", icon: List, labelKey: "format.bulletList" },
    { format: "numberedList", icon: ListOrdered, labelKey: "format.numberedList" },
    { format: "link", icon: Link2, labelKey: "format.link" },
  ],
];

const buttonClass =
  "flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent";

/**
 * Formatting toolbar for a rich-text editor. One horizontally scrollable
 * row on mobile (groups separated by dividers), tooltips + aria-labels
 * from i18n, and mousedown prevention so tapping a button never loses
 * the textarea selection it is about to format.
 */
export function RichTextToolbar({
  editor,
  disabled = false,
  className,
  fullscreen,
  variant,
}: {
  variant?: "composer";
  editor: RichTextEditor;
  disabled?: boolean;
  className?: string;
  fullscreen?: { isFullscreen: boolean; onToggle: () => void };
}) {
  const { t } = useI18n();
  if (variant === "composer") {
    return <ComposerToolbar editor={editor} disabled={disabled} className={className} fullscreen={fullscreen} />;
  }
  return (
    <div
      role="toolbar"
      aria-label={t("format.toolbar")}
      className={`flex items-center gap-0.5 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${className ?? ""}`}
    >
      {GROUPS.map((group, groupIndex) => (
        <div key={groupIndex} className="flex items-center gap-0.5" role="group">
          {groupIndex > 0 && <span aria-hidden="true" className="mx-1 h-6 w-px shrink-0 bg-border" />}
          {group.map(({ format, icon: Icon, labelKey }) => (
            <button
              key={format}
              type="button"
              disabled={disabled}
              aria-label={t(labelKey)}
              title={t(labelKey)}
              className={buttonClass}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => editor.applyFormat(format)}
            >
              <Icon className="size-[18px]" aria-hidden="true" />
            </button>
          ))}
        </div>
      ))}
      <span aria-hidden="true" className="mx-1 h-6 w-px shrink-0 bg-border" />
      <button
        type="button"
        disabled={disabled || !editor.canUndo}
        aria-label={t("format.undo")}
        title={t("format.undo")}
        className={buttonClass}
        onMouseDown={(event) => event.preventDefault()}
        onClick={editor.undo}
      >
        <Undo2 className="size-[18px]" aria-hidden="true" />
      </button>
      <button
        type="button"
        disabled={disabled || !editor.canRedo}
        aria-label={t("format.redo")}
        title={t("format.redo")}
        className={buttonClass}
        onMouseDown={(event) => event.preventDefault()}
        onClick={editor.redo}
      >
        <Redo2 className="size-[18px]" aria-hidden="true" />
      </button>
      {fullscreen && (
        <button
          type="button"
          disabled={disabled}
          aria-label={fullscreen.isFullscreen ? t("format.exitFullscreen") : t("format.fullscreen")}
          aria-pressed={fullscreen.isFullscreen}
          title={fullscreen.isFullscreen ? t("format.exitFullscreen") : t("format.fullscreen")}
          className={buttonClass}
          onMouseDown={(event) => event.preventDefault()}
          onClick={fullscreen.onToggle}
        >
          {fullscreen.isFullscreen ? (
            <Minimize className="size-[18px]" aria-hidden="true" />
          ) : (
            <Maximize className="size-[18px]" aria-hidden="true" />
          )}
        </button>
      )}
    </div>
  );
}

const formats = GROUPS.flat();
const primaryFormats = new Set<RichFormat>(["bold", "italic", "link"]);
const quickFormats = formats.filter(({ format }) => primaryFormats.has(format));
const extraFormats = formats.filter(({ format }) => !primaryFormats.has(format));

/** Keep common actions, More and fullscreen in reach without horizontal scrolling. */
function ComposerToolbar({
  editor,
  disabled,
  className,
  fullscreen,
}: Parameters<typeof RichTextToolbar>[0]) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const [tabStop, setTabStop] = useState("bold");

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (expanded && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setExpanded(false);
      more.current?.focus();
      return;
    }
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"))
      .filter((button) => getComputedStyle(button).display !== "none");
    const index = buttons.indexOf(event.target as HTMLButtonElement);
    if (index < 0) return;
    event.preventDefault();
    const step = event.key === "ArrowRight" ? 1 : -1;
    const target = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
      : (index + step + buttons.length) % buttons.length;
    buttons[target]?.focus();
  }

  function action(id: string, label: string, Icon: LucideIcon, onClick: () => void, unavailable = false) {
    const historyAction = id === "undo" || id === "redo";
    return (
      <button
        key={id}
        ref={id === "more" ? more : undefined}
        type="button"
        disabled={disabled || unavailable}
        tabIndex={tabStop === id ? 0 : -1}
        onFocus={() => setTabStop(id)}
        aria-label={label}
        title={label}
        aria-expanded={id === "more" ? expanded : undefined}
        aria-pressed={id === "fullscreen" ? fullscreen?.isFullscreen : undefined}
        className={cn(
          buttonClass,
          "rounded-(--radius-control) hover:bg-primary/10 hover:text-primary-text aria-expanded:bg-primary/10 aria-expanded:text-primary-text aria-pressed:text-primary-text",
          historyAction && !expanded && "hidden @xs:flex",
          id === "fullscreen" && "text-foreground",
        )}
        onMouseDown={(event) => event.preventDefault()}
        onClick={onClick}
      >
        <Icon className="size-4.5" aria-hidden="true" />
      </button>
    );
  }

  function formatButtons(group: typeof formats) {
    return group.map(({ format, icon, labelKey }) =>
      action(format, t(labelKey), icon, () => editor.applyFormat(format))
    );
  }

  return (
    <section className={cn("@container min-w-0", className)}>
      <section
        role="toolbar"
        aria-label={t("format.toolbar")}
        onKeyDown={handleKeyDown}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setTabStop("bold");
        }}
        className="flex min-w-0 flex-wrap items-center justify-between rounded-xl bg-muted/50 p-1"
      >
        {formatButtons(quickFormats)}
        {action("more", t("common.more"), Ellipsis, () => setExpanded(!expanded))}
        <section
          role="presentation"
          className={cn("flex items-center @xs:ml-auto", expanded && "basis-full justify-evenly @xs:basis-auto")}
        >
          {action("undo", t("format.undo"), Undo2, editor.undo, !editor.canUndo)}
          {action("redo", t("format.redo"), Redo2, editor.redo, !editor.canRedo)}
          {fullscreen && action("fullscreen",
            t(fullscreen.isFullscreen ? "format.exitFullscreen" : "format.fullscreen"),
            fullscreen.isFullscreen ? Minimize : Maximize, fullscreen.onToggle)}
        </section>
        {expanded && (
          <section role="group" aria-label={t("common.more")} className="mt-1 grid min-w-0 basis-full grid-cols-4 justify-items-center border-t border-border pt-1 @sm:grid-cols-8">
            {formatButtons(extraFormats)}
          </section>
        )}
      </section>
    </section>
  );
}
