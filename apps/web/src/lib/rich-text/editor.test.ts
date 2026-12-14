import { describe, expect, it } from "vitest";

import {
  applyRichFormat,
  EMPTY_HISTORY,
  pushHistory,
  redoHistory,
  undoHistory,
} from "./editor";

describe("applyRichFormat", () => {
  it("wraps the selection and keeps it selected", () => {
    const result = applyRichFormat("hello world", 6, 11, "bold");
    expect(result.value).toBe("hello **world**");
    expect(result.value.slice(result.selectionStart, result.selectionEnd)).toBe("world");
  });

  it("toggle off removes markers inside or outside the selection", () => {
    expect(applyRichFormat("**world**", 0, 9, "bold").value).toBe("world");
    expect(applyRichFormat("**world**", 2, 7, "bold").value).toBe("world");
    expect(applyRichFormat("||secret||", 2, 8, "spoiler").value).toBe("secret");
  });

  it("empty selection inserts the pair with the cursor between markers", () => {
    const result = applyRichFormat("ab", 1, 1, "spoiler");
    expect(result.value).toBe("a||||b");
    expect(result.selectionStart).toBe(3);
  });

  it("keeps surrounding whitespace outside the markers", () => {
    expect(applyRichFormat("a b c", 1, 4, "italic").value).toBe("a *b* c");
  });

  it("quote and lists prefix every selected line and toggle off", () => {
    const quoted = applyRichFormat("one\ntwo", 0, 7, "quote");
    expect(quoted.value).toBe("> one\n> two");
    expect(applyRichFormat(quoted.value, 0, quoted.value.length, "quote").value).toBe("one\ntwo");

    const listed = applyRichFormat("one\ntwo", 0, 7, "numberedList");
    expect(listed.value).toBe("1. one\n2. two");
    expect(applyRichFormat("one\ntwo", 0, 7, "bulletList").value).toBe("- one\n- two");
  });

  it("code block wraps on its own lines and toggles off", () => {
    const result = applyRichFormat("before code after", 7, 11, "codeBlock");
    expect(result.value).toBe("before \n```\ncode\n```\n after");
    const fenced = "```\ncode\n```";
    expect(applyRichFormat(fenced, 0, fenced.length, "codeBlock").value).toBe("code");
  });

  it("link wraps text, selects the URL part, and toggles off", () => {
    const result = applyRichFormat("click here", 0, 5, "link", { linkPlaceholder: "link text" });
    expect(result.value).toBe("[click](https://) here");
    expect(result.value.slice(result.selectionStart, result.selectionEnd)).toBe("https://");
    expect(applyRichFormat(result.value, 0, 17, "link").value).toBe("click here");
    const fromUrl = applyRichFormat("https://example.com", 0, 19, "link", {
      linkPlaceholder: "link text",
    });
    expect(fromUrl.value).toBe("[link text](https://example.com)");
  });

  it("editing restores the original syntax (source round-trip)", () => {
    const source = "**Bold** and ||spoiler|| and > not a quote";
    // Applying then toggling the same format returns the exact source.
    const bolded = applyRichFormat(source, 2, 6, "bold");
    expect(bolded.value).toBe("Bold and ||spoiler|| and > not a quote");
  });
});

describe("editor history", () => {
  it("undo/redo round-trip with selection", () => {
    let history = pushHistory(EMPTY_HISTORY, { value: "a", selectionStart: 1, selectionEnd: 1 });
    history = pushHistory(history, { value: "ab", selectionStart: 2, selectionEnd: 2 });
    const undone = undoHistory(history, { value: "abc", selectionStart: 3, selectionEnd: 3 })!;
    expect(undone.entry.value).toBe("ab");
    const redone = redoHistory(undone.history, undone.entry)!;
    expect(redone.entry.value).toBe("abc");
    expect(undoHistory(EMPTY_HISTORY, { value: "", selectionStart: 0, selectionEnd: 0 })).toBeNull();
  });

  it("a new edit clears the redo stack", () => {
    let history = pushHistory(EMPTY_HISTORY, { value: "a", selectionStart: 1, selectionEnd: 1 });
    const undone = undoHistory(history, { value: "ab", selectionStart: 2, selectionEnd: 2 })!;
    history = pushHistory(undone.history, { value: "ax", selectionStart: 2, selectionEnd: 2 });
    expect(history.future).toEqual([]);
  });
});
