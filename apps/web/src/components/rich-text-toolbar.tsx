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
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";

import { cn } from "@blabber/ui/lib/utils";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@blabber/ui/components/dropdown-menu";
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
    getTextarea: () => textareaRef.current,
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
  "flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent";
const primaryFormats = new Set<RichFormat>(["bold", "italic", "link"]);
const quickFormats = GROUPS.flat().filter(({ format }) => primaryFormats.has(format));
const extraGroups = GROUPS.map(group => group.filter(({ format }) => !primaryFormats.has(format))).filter(group => group.length > 0);

/** A quiet, compact formatting strip for all editors, with a fullscreen-aware
 *  menu for the less common actions. 44px targets remain available; the row
 *  wraps in a very narrow inline editor rather than scrolling sideways. */
export function RichTextToolbar({
  editor,
  disabled = false,
  className,
  fullscreen,
  onMenuOpenChange,
}: {
  /** Existing composer callers share the same compact layout as inline editors. */
  variant?: "composer";
  editor: RichTextEditor;
  disabled?: boolean;
  className?: string;
  fullscreen?: { isFullscreen: boolean; onToggle: () => void };
  onMenuOpenChange?: (open: boolean, reason: string) => void;
}) {
  const { t } = useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const [tabStop, setTabStop] = useState("bold");
  const applied = useRef(false);

  // A portalled menu is not a DOM descendant of a disabled fieldset. Close
  // it explicitly when the parent editor starts publishing or becomes locked.
  useEffect(() => {
    if (!disabled || !menuOpen) return;
    setMenuOpen(false);
    onMenuOpenChange?.(false, "disabled");
  }, [disabled, menuOpen, onMenuOpenChange]);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    // Menu items live in a portal and handle their own arrow keys. Their
    // React events still bubble through this toolbar, so check DOM ownership.
    if (menuOpen || !event.currentTarget.contains(event.target as Node)) return;
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"));
    const index = buttons.indexOf(event.target as HTMLButtonElement);
    if (index < 0 || !buttons.length) return;
    event.preventDefault();
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const step = (event.key === "ArrowRight" ? 1 : -1) * (rtl ? -1 : 1);
    const target = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
      : (index + step + buttons.length) % buttons.length;
    buttons[target]?.focus();
  }
  function useMenuAction(action: () => void) {
    // Base UI normally restores focus to the trigger. Formatting instead
    // returns users to the text they just changed, without losing selection.
    applied.current = true;
    action();
  }
  function quickAction(id: string, label: string, Icon: LucideIcon, onClick: () => void, pressed?: boolean) {
    return (
      <button
        key={id}
        type="button"
        disabled={disabled}
        tabIndex={tabStop === id ? 0 : -1}
        onFocus={() => setTabStop(id)}
        aria-label={label}
        title={label}
        aria-pressed={pressed}
        className={cn(buttonClass, id === "fullscreen" && "ms-auto")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={onClick}
      >
        <Icon className="size-[17px]" aria-hidden="true" />
      </button>
    );
  }
  return (
    <div
      role="toolbar"
      aria-label={t("format.toolbar")}
      onKeyDown={handleKeyDown}
      onBlur={(event) => {
        if (!menuOpen && !event.currentTarget.contains(event.relatedTarget)) setTabStop("bold");
      }}
      className={cn("flex min-w-0 flex-wrap items-center gap-y-0.5", className)}
    >
      {quickFormats.map(({format, icon, labelKey}) => quickAction(format, t(labelKey), icon, () => editor.applyFormat(format)))}
      <DropdownMenu
        open={menuOpen && !disabled}
        modal={false}
        onOpenChange={(open, details) => {
          if (open) {
            applied.current = false;
            setTabStop("more");
          }
          setMenuOpen(open);
          onMenuOpenChange?.(open, details.reason);
        }}
      >
        <DropdownMenuTrigger
          render={<button
            type="button"
            disabled={disabled}
            tabIndex={tabStop === "more" ? 0 : -1}
            onFocus={() => setTabStop("more")}
            onMouseDown={(event) => event.preventDefault()}
            aria-label={t("common.more")}
            title={t("common.more")}
            className={cn(buttonClass, "aria-expanded:bg-muted aria-expanded:text-foreground")}
          />}
        >
          <Ellipsis className="size-[17px]" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          aria-label={t("format.toolbar")}
          align="start"
          className="w-56 max-h-[min(var(--available-height),22rem)]"
          finalFocus={() => applied.current ? editor.getTextarea() ?? true : true}
        >
          {extraGroups.map((group, index) => (
            <DropdownMenuGroup key={index}>
              {index > 0 && <DropdownMenuSeparator />}
              {group.map(({format, icon: Icon, labelKey}) => (
                <DropdownMenuItem key={format} disabled={disabled} onClick={() => useMenuAction(() => editor.applyFormat(format))}>
                  <Icon aria-hidden="true" />{t(labelKey)}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem disabled={disabled || !editor.canUndo} onClick={() => useMenuAction(editor.undo)}>
              <Undo2 aria-hidden="true" />{t("format.undo")}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={disabled || !editor.canRedo} onClick={() => useMenuAction(editor.redo)}>
              <Redo2 aria-hidden="true" />{t("format.redo")}
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {fullscreen && quickAction("fullscreen",
        t(fullscreen.isFullscreen ? "format.exitFullscreen" : "format.fullscreen"),
        fullscreen.isFullscreen ? Minimize : Maximize, fullscreen.onToggle, fullscreen.isFullscreen)}
    </div>
  );
}
