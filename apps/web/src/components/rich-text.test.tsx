import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { RichText } from "./rich-text";
import { RichTextToolbar, useRichTextEditor } from "./rich-text-toolbar";

// Hashtag/mention links need a router in the real app; here a plain
// anchor is enough to assert they render as links.
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, className, onClick }: any) => (
    <a href="/mock" className={className} onClick={onClick}>
      {children}
    </a>
  ),
}));

beforeEach(() => {
  window.localStorage.setItem("incommon:language", "en");
});

describe("RichText rendering", () => {
  it("renders the exact formatting examples", () => {
    const { container } = render(
      <RichText content={"**Bold text** *Italic text* ***Bold and italic*** __Underlined text__ ~~Deleted text~~"} />,
    );
    expect(container.querySelector("strong")).toHaveTextContent("Bold text");
    expect(container.querySelector("em")).toHaveTextContent("Italic text");
    expect(container.querySelector("strong em")).toHaveTextContent("Bold and italic");
    expect(container.querySelector("u")).toHaveTextContent("Underlined text");
    expect(container.querySelector("s")).toHaveTextContent("Deleted text");
  });

  it("renders quote, lists, code and links; code is not formatted", () => {
    const { container } = render(
      <RichText
        content={"> This is a quote\n\n- one\n- two\n\n1. first\n\n`**raw**` [site](https://example.com) https://example.com/test_page"}
      />,
    );
    expect(container.querySelector("blockquote")).toHaveTextContent("This is a quote");
    expect(container.querySelectorAll("ul li")).toHaveLength(2);
    expect(container.querySelectorAll("ol li")).toHaveLength(1);
    expect(container.querySelector("code")).toHaveTextContent("**raw**");
    expect(screen.getByRole("link", { name: "site" })).toHaveAttribute("href", "https://example.com");
    expect(screen.getByRole("link", { name: "https://example.com/test_page" })).toBeInTheDocument();
  });

  it("mention and hashtag become links, Polish characters survive", () => {
    render(<RichText content="**Polskie znaki: ąęśćźżółń** @username #hashtag" />);
    expect(screen.getByText(/Polskie znaki: ąęśćźżółń/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "@username" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "#hashtag" })).toBeInTheDocument();
  });

  it("malformed input renders literally and HTML is inert text", () => {
    const { container } = render(
      <RichText content={"** **** |||| ~~ __ unclosed **bold 2 * 3 * 4 username_underscore <script>alert(1)</script>"} />,
    );
    expect(container.querySelector("script")).toBeNull();
    expect(container.textContent).toContain("2 * 3 * 4");
    expect(container.textContent).toContain("username_underscore");
    expect(container.textContent).toContain("<script>alert(1)</script>");
  });
});

describe("spoilers", () => {
  it("hidden until click, independent, formatting inside, no post navigation", async () => {
    const user = userEvent.setup();
    const onCardClick = vi.fn();
    render(
      <div onClick={onCardClick}>
        <RichText content="Normal text ||**hidden text**|| and ||second|| end." />
      </div>,
    );
    const buttons = screen.getAllByRole("button", { name: "Show spoiler" });
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toHaveAttribute("aria-expanded", "false");
    expect(buttons[0]).toHaveClass("text-transparent");

    await user.click(buttons[0]!);
    expect(onCardClick).not.toHaveBeenCalled();
    const revealed = screen.getByRole("button", { name: "Hide spoiler" });
    expect(revealed).toHaveAttribute("aria-expanded", "true");
    expect(revealed.querySelector("strong")).toHaveTextContent("hidden text");
    // The other spoiler is still hidden.
    expect(screen.getAllByRole("button", { name: "Show spoiler" })).toHaveLength(1);

    await user.click(revealed);
    expect(screen.getAllByRole("button", { name: "Show spoiler" })).toHaveLength(2);
    expect(onCardClick).not.toHaveBeenCalled();
  });

  it("keyboard: Enter reveals, Enter hides again", async () => {
    const user = userEvent.setup();
    render(<RichText content="||Secret message||" />);
    screen.getByRole("button", { name: "Show spoiler" }).focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Hide spoiler" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Show spoiler" })).toBeInTheDocument();
  });

  it("multi-line spoiler in a quote", async () => {
    const user = userEvent.setup();
    const { container } = render(<RichText content={"> ||line one\n> line two||"} />);
    expect(container.querySelector("blockquote")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show spoiler" }));
    expect(screen.getByRole("button", { name: "Hide spoiler" }).textContent).toContain("line two");
  });

  it("snippet and plain modes redact spoiler content from the DOM", () => {
    const { container, rerender } = render(
      <RichText content="before ||top secret|| after" mode="snippet" />,
    );
    expect(container.textContent).not.toContain("top secret");
    expect(container.textContent).toContain("before");
    rerender(<RichText content="before ||top secret|| after" mode="plain" />);
    expect(container.textContent).not.toContain("top secret");
    expect(container.textContent).toContain("Spoiler hidden");
  });
});

function EditorHarness({ initial = "hello world" }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const editor = useRichTextEditor({ value, onChange: setValue, textareaRef });
  return (
    <div>
      <RichTextToolbar editor={editor} fullscreen={{ isFullscreen: false, onToggle: () => undefined }} />
      <textarea
        aria-label="editor"
        ref={textareaRef}
        value={value}
        onChange={(event) => editor.onValueChange(event.target.value)}
        onKeyDown={(event) => editor.handleKeyDown(event)}
      />
      <RichText content={value} />
    </div>
  );
}

describe("rich text toolbar + editor hook", () => {
  it("wraps the selection, toggles off, undo/redo restore", async () => {
    const user = userEvent.setup();
    render(<EditorHarness />);
    const textarea = screen.getByLabelText("editor") as HTMLTextAreaElement;
    textarea.focus();
    textarea.setSelectionRange(6, 11);

    await user.click(screen.getByRole("button", { name: "Bold" }));
    expect(textarea).toHaveValue("hello **world**");

    // Selection is restored over the formatted word; Bold toggles off.
    await user.click(screen.getByRole("button", { name: "Bold" }));
    expect(textarea).toHaveValue("hello world");

    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(textarea).toHaveValue("hello **world**");
    await user.click(screen.getByRole("button", { name: "Redo" }));
    expect(textarea).toHaveValue("hello world");
  });

  it("spoiler button wraps and the preview hides it", async () => {
    const user = userEvent.setup();
    render(<EditorHarness initial="secret" />);
    const textarea = screen.getByLabelText("editor") as HTMLTextAreaElement;
    textarea.focus();
    textarea.setSelectionRange(0, 6);
    await user.click(screen.getByRole("button", { name: "Spoiler" }));
    expect(textarea).toHaveValue("||secret||");
    expect(screen.getByRole("button", { name: "Show spoiler" })).toBeInTheDocument();
  });

  it("Ctrl+B/I/U and Ctrl+Z / Ctrl+Shift+Z work inside the editor", async () => {
    const user = userEvent.setup();
    render(<EditorHarness />);
    const textarea = screen.getByLabelText("editor") as HTMLTextAreaElement;
    textarea.focus();
    textarea.setSelectionRange(0, 5);
    await user.keyboard("{Control>}b{/Control}");
    expect(textarea).toHaveValue("**hello** world");
    await user.keyboard("{Control>}z{/Control}");
    expect(textarea).toHaveValue("hello world");
    await user.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
    expect(textarea).toHaveValue("**hello** world");
  });

  it("toolbar is a labelled toolbar with fullscreen control", () => {
    render(<EditorHarness />);
    expect(screen.getByRole("toolbar", { name: "Text formatting" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Fullscreen editor" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Quote" })).toHaveAttribute("title", "Quote");
  });

  it("editing shows the original syntax again", () => {
    render(<EditorHarness initial="**Bold** ||spoiler||" />);
    expect(screen.getByLabelText("editor")).toHaveValue("**Bold** ||spoiler||");
  });
});
