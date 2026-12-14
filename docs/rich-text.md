# Rich text formatting

One parser and one renderer serve every user-authored text surface:
feed, post detail, replies, comments, quoted posts, reposts, threads,
articles, DMs, groups, channels, drafts, composer preview, bio,
bookmarks, search and notifications.

- Parser: `apps/web/src/lib/rich-text/parser.ts` — hand-written
  recursive-descent parser producing an AST (not a chain of regex
  replacements). Never throws; malformed input degrades to literal text.
- Renderer: `apps/web/src/components/rich-text.tsx` (`RichText`) —
  turns the AST into React nodes. User text is never injected as HTML.
- Editor operations: `apps/web/src/lib/rich-text/editor.ts` (pure
  wrap/toggle/undo logic) and `apps/web/src/components/rich-text-toolbar.tsx`
  (toolbar + `useRichTextEditor` hook).
- The stored source is never rewritten. Editing shows the original
  syntax again; no database migration is involved.

## Syntax

| Syntax | Result |
| --- | --- |
| `**Bold text**` | **bold** |
| `*Italic text*` or `_Italic text_` | *italic* |
| `***Bold and italic***` | bold + italic |
| `__Underlined text__` | underline |
| `~~Deleted text~~` | strikethrough |
| `\|\|Secret message\|\|` | spoiler (hidden until clicked) |
| `` `inline code` `` | code, no formatting inside |
| ` ``` ` fenced block (optional language) | code block, no formatting inside |
| `> This is a quote` | blockquote (consecutive `>` lines group) |
| `>>> …` | quotes everything that follows |
| `- item` / `* item` / `+ item` | bulleted list (indent for nesting) |
| `1. item` / `1) item` | numbered list |
| `[label](https://example.com)` | link (label may be formatted) |
| `https://example.com/test_page`, `www.example.com` | auto-link |
| `#hashtag` (Polish letters work: `#zażółć`) | hashtag link |
| `@username` | mention link |
| `# Heading` … `### Heading` | headings (articles) |
| blank line | new paragraph; single newline is a line break |
| `\*`, `\|`, `\_`, `\\` … | escaped literal character |
| emoji | pass through untouched |

Formatting nests: `**Bold with *italic inside***`,
`||**Bold spoiler**||`, spoilers inside quotes, quotes and lists inside
spoilers (multi-line spoilers keep their line breaks).

## Safety rules

- Raw HTML (`<script>`, `<b>`, …) is plain text, always.
- Link targets are validated against an allow-list: `http:`, `https:`,
  `mailto:`. Anything else (`javascript:`, `data:`, `file:`,
  protocol-relative `//…`) renders as the literal markdown source.
- Nothing inside inline code or a code block is formatted, linked, or
  turned into a hashtag/mention.
- A URL is consumed as one token, so `_`, `*`, `#`, `@` inside it are
  never formatting, hashtags or mentions
  (`https://example.com/test_page` stays one link). Trailing sentence
  punctuation is not part of the URL.
- E-mail addresses are not mentions; `username_underscore` is not
  italic; `2 * 3 * 4` is not italic.
- Malformed input stays literal and never breaks the surrounding text:
  `**`, `****`, `*`, `|||`, `||||`, `~~`, `__`, unclosed `**bold`,
  unclosed `||spoiler`, unclosed code fences (content is kept).

## Spoilers

- Hidden by default: covered block (theme tokens, works in light and
  dark), no hover reveal.
- Reveal/hide with click, tap, Enter or Space. The spoiler is a
  `role="button"` element with `aria-expanded` and a localized
  show/hide label; hidden content is `aria-hidden` and its links are
  neither focusable nor clickable until revealed.
- Each spoiler is independent; formatting and line breaks work inside.
- Clicking a spoiler never opens the post or follows the surrounding
  card (`stopPropagation` + `preventDefault`).
- Snippets never leak: `RichText mode="snippet"` / `mode="plain"` and
  `richTextToPlainText()` / `richTextSnippet()` redact spoiler content
  out of the output entirely (notifications, search results and
  highlighting, conversation previews, pinned/reply previews, quoted
  previews, draft list, bio lists). Pass
  `spoilerPlaceholder: null` only where the author themselves is the
  audience.

## Renderer modes

```tsx
<RichText content={post.content} />                    // block layout
<RichText content={message.content} tone="inherit" />  // chat bubble
<RichText content={comment.content} mode="inline" />   // flattened inline
<RichText content={post.content} mode="snippet" />     // non-interactive, spoiler-redacted
<RichText content={post.content} mode="plain" />       // text only, spoiler-redacted
<RichText content={quoted.content} interactive={false} /> // inside a link card
```

## Toolbar and shortcuts

Every editor (post/thread/article/reply/quote composer, post edit, chat
composer, message edit, channel comments, bio) has the same toolbar:
bold, italic, underline, strikethrough, spoiler, inline code, code
block, quote, bulleted/numbered list, link, undo, redo, fullscreen.
Buttons wrap or unwrap (toggle) the current selection, keep the
selection/cursor sensible, scroll horizontally on mobile, and carry
localized tooltips + `aria-label`s. Tapping a button never loses the
textarea selection.

Shortcuts work only inside an editor textarea:
`Ctrl/Cmd+B` bold, `Ctrl/Cmd+I` italic, `Ctrl/Cmd+U` underline,
`Ctrl/Cmd+Z` undo, `Ctrl/Cmd+Shift+Z` (or `Ctrl+Y`) redo. Undo history
covers toolbar actions and typing (coalesced per burst).

## Known limitations

- Server-side surfaces outside the web renderer still use raw text:
  OG/embed descriptions and push-notification bodies can include
  spoiler source. Redacting them needs the same plain-text extraction
  on the server (tracked with the share/embed work).
- `packages/api` `renderMarkdownLite` (HTML string, currently only used
  by its own tests) does not know spoilers/underline/strike; the web
  renderer above is the source of truth.
- Admin/moderation lists intentionally show raw source so moderators
  can see exactly what was posted.
