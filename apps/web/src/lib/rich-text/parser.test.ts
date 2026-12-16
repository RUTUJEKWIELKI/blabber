import { describe, expect, it } from "vitest";

import {
  parseRichInline,
  parseRichText,
  richTextSnippet,
  richTextToPlainText,
  safeLinkHref,
  type RichInlineNode,
} from "./parser";

function inline(source: string): RichInlineNode[] {
  const blocks = parseRichText(source);
  expect(blocks).toHaveLength(1);
  const block = blocks[0]!;
  if (block.type !== "paragraph") throw new Error(`expected paragraph, got ${block.type}`);
  return block.children;
}

function types(nodes: RichInlineNode[]): string[] {
  return nodes.map((node) => node.type);
}

describe("rich text parser — exact examples", () => {
  it("**Bold text**", () => {
    expect(inline("**Bold text**")).toEqual([
      { type: "bold", children: [{ type: "text", value: "Bold text" }] },
    ]);
  });

  it("*Italic text* and _italic_", () => {
    expect(inline("*Italic text*")).toEqual([
      { type: "italic", children: [{ type: "text", value: "Italic text" }] },
    ]);
    expect(inline("_Italic text_")).toEqual([
      { type: "italic", children: [{ type: "text", value: "Italic text" }] },
    ]);
  });

  it("***Bold and italic***", () => {
    expect(inline("***Bold and italic***")).toEqual([
      {
        type: "bold",
        children: [{ type: "italic", children: [{ type: "text", value: "Bold and italic" }] }],
      },
    ]);
  });

  it("__Underlined text__", () => {
    expect(inline("__Underlined text__")).toEqual([
      { type: "underline", children: [{ type: "text", value: "Underlined text" }] },
    ]);
  });

  it("~~Deleted text~~", () => {
    expect(inline("~~Deleted text~~")).toEqual([
      { type: "strike", children: [{ type: "text", value: "Deleted text" }] },
    ]);
  });

  it("||Secret message||", () => {
    expect(inline("||Secret message||")).toEqual([
      { type: "spoiler", children: [{ type: "text", value: "Secret message" }] },
    ]);
  });

  it("Normal text ||hidden text|| normal text.", () => {
    const nodes = inline("Normal text ||hidden text|| normal text.");
    expect(types(nodes)).toEqual(["text", "spoiler", "text"]);
    expect(nodes[0]).toEqual({ type: "text", value: "Normal text " });
    expect(nodes[2]).toEqual({ type: "text", value: " normal text." });
  });

  it("||First spoiler|| and ||Second spoiler|| are independent", () => {
    const nodes = inline("||First spoiler|| and ||Second spoiler||");
    expect(types(nodes)).toEqual(["spoiler", "text", "spoiler"]);
  });

  it("**Bold with *italic inside***", () => {
    expect(inline("**Bold with *italic inside***")).toEqual([
      {
        type: "bold",
        children: [
          { type: "text", value: "Bold with " },
          { type: "italic", children: [{ type: "text", value: "italic inside" }] },
        ],
      },
    ]);
  });

  it("||**Bold spoiler**||", () => {
    expect(inline("||**Bold spoiler**||")).toEqual([
      {
        type: "spoiler",
        children: [{ type: "bold", children: [{ type: "text", value: "Bold spoiler" }] }],
      },
    ]);
  });

  it("> This is a quote", () => {
    const blocks = parseRichText("> This is a quote");
    expect(blocks).toEqual([
      {
        type: "blockquote",
        children: [
          { type: "paragraph", children: [{ type: "text", value: "This is a quote" }] },
        ],
      },
    ]);
  });

  it("preserves Polish diacritics in bold and plain text", () => {
    expect(inline("**Polskie znaki: ąęśćźżółń**")).toEqual([
      { type: "bold", children: [{ type: "text", value: "Polskie znaki: ąęśćźżółń" }] },
    ]);
    expect(richTextToPlainText("#zażółć gęślą jaźń")).toBe("#zażółć gęślą jaźń");
  });

  it("@username #hashtag", () => {
    const nodes = inline("@username #hashtag");
    expect(types(nodes)).toEqual(["mention", "text", "hashtag"]);
    expect(nodes[0]).toMatchObject({ username: "username" });
    expect(nodes[2]).toMatchObject({ tag: "hashtag" });
  });

  it("https://example.com/test_page is one URL, underscore not italic", () => {
    expect(inline("https://example.com/test_page")).toEqual([
      { type: "url", href: "https://example.com/test_page", value: "https://example.com/test_page" },
    ]);
  });
});

describe("rich text parser — blocks and nesting", () => {
  it("paragraphs, line breaks and repeated blank lines", () => {
    const blocks = parseRichText("one\ntwo\n\n\n\nthree");
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({ type: "paragraph" });
    expect(types((blocks[0] as { children: RichInlineNode[] }).children)).toEqual([
      "text",
      "break",
      "text",
    ]);
    expect(richTextToPlainText("one\ntwo\n\n\n\nthree")).toBe("one\ntwo\nthree");
  });

  it("unordered, ordered and nested lists", () => {
    const blocks = parseRichText("- a\n- **b**\n  - c\n\n1. first\n2. second");
    expect(blocks[0]).toMatchObject({ type: "list", ordered: false });
    const list = blocks[0] as Extract<(typeof blocks)[number], { type: "list" }>;
    expect(list.items).toHaveLength(2);
    expect(list.items[1]!.sublist?.items).toHaveLength(1);
    expect(blocks[1]).toMatchObject({ type: "list", ordered: true, start: 1 });
  });

  it(">>> quotes everything that follows", () => {
    const blocks = parseRichText("intro\n\n>>> quoted\nstill quoted\n\n- in quote");
    expect(blocks[0]).toMatchObject({ type: "paragraph" });
    expect(blocks[1]).toMatchObject({ type: "blockquote" });
    const quote = blocks[1] as Extract<(typeof blocks)[number], { type: "blockquote" }>;
    expect(quote.children.map((b) => b.type)).toEqual(["paragraph", "list"]);
  });

  it("multi-line spoiler keeps formatting and breaks", () => {
    const nodes = inline("||line one\n**line two**||");
    expect(nodes[0]!.type).toBe("spoiler");
    const spoiler = nodes[0] as Extract<RichInlineNode, { type: "spoiler" }>;
    expect(types(spoiler.children)).toEqual(["text", "break", "bold"]);
  });

  it("headings still work for articles", () => {
    expect(parseRichText("# Title\n\n## Sub")[0]).toMatchObject({ type: "heading", level: 1 });
  });

  it.each(["*️⃣", "*⃣"])("preserves %s keycaps alongside literal and formatting stars", (keycap) => {
    const pair = keycap + keycap;
    expect(inline(pair)).toEqual([{ type: "text", value: pair }]);
    expect(inline(`*${pair}*`)).toEqual([
      { type: "italic", children: [{ type: "text", value: pair }] },
    ]);
    expect(inline(`**a${keycap}b**`)).toEqual([
      { type: "bold", children: [{ type: "text", value: `a${keycap}b` }] },
    ]);
    expect(inline(`**a*${keycap}`)).toEqual([{ type: "text", value: `**a*${keycap}` }]);
    expect(inline(`\\*${keycap}\\*`)).toEqual([{ type: "text", value: `*${keycap}*` }]);
  });

  it("emoji pass through untouched, also inside formatting", () => {
    expect(richTextToPlainText("cześć 👋 **🔥 ogień** 🎉")).toBe("cześć 👋 🔥 ogień 🎉");
  });
});

describe("rich text parser — code and escaping", () => {
  it("no formatting inside inline code", () => {
    expect(inline("`**not bold** ||not spoiler|| @x #y`")).toEqual([
      { type: "code", value: "**not bold** ||not spoiler|| @x #y" },
    ]);
  });

  it("no formatting inside fenced code, language kept", () => {
    const blocks = parseRichText("```ts\nconst a = **b**;\n// ||x||\n```\n\nafter");
    expect(blocks[0]).toEqual({
      type: "codeBlock",
      value: "const a = **b**;\n// ||x||",
      language: "ts",
    });
    expect(blocks[1]).toMatchObject({ type: "paragraph" });
  });

  it("unclosed fence keeps its content", () => {
    expect(parseRichText("```\ncode **here**")[0]).toMatchObject({
      type: "codeBlock",
      value: "code **here**",
    });
  });

  it("escaped delimiters are literal", () => {
    expect(richTextToPlainText("\\*\\*not bold\\*\\* \\|\\|not spoiler\\|\\|")).toBe(
      "**not bold** ||not spoiler||",
    );
    expect(types(inline("\\*\\*not bold\\*\\*"))).toEqual(["text"]);
  });
});

describe("rich text parser — links and protocol safety", () => {
  it("markdown link with formatted label", () => {
    const nodes = inline("[**bold** link](https://example.com/a_(b))");
    expect(nodes[0]).toMatchObject({ type: "link", href: "https://example.com/a_(b)" });
  });

  it("dangerous protocols stay literal text", () => {
    for (const source of [
      "[x](javascript:alert(1))",
      "[x](data:text/html;base64,PHNjcmlwdD4=)",
      "[x](vbscript:msgbox)",
      "[x](file:///etc/passwd)",
      "[x](//evil.example)",
    ]) {
      const nodes = inline(source);
      expect(types(nodes)).not.toContain("link");
      expect(richTextToPlainText(source)).toBe(source);
    }
    expect(safeLinkHref("https://example.com")).toBe("https://example.com");
    expect(safeLinkHref("mailto:ola@example.com")).toBe("mailto:ola@example.com");
    expect(safeLinkHref("javascript:alert(1)")).toBeNull();
  });

  it("raw HTML is plain text", () => {
    expect(richTextToPlainText("<script>alert(1)</script> <b>x</b>")).toBe(
      "<script>alert(1)</script> <b>x</b>",
    );
    expect(types(inline("<img src=x onerror=alert(1)>"))).toEqual(["text"]);
  });

  it("auto-URL trims sentence punctuation and keeps query/hash intact", () => {
    const nodes = inline("Zobacz https://example.com/a_b?x=1&y=2#frag, potem.");
    const url = nodes.find((n) => n.type === "url");
    expect(url).toMatchObject({ href: "https://example.com/a_b?x=1&y=2#frag" });
    expect(types(nodes)).not.toContain("hashtag");
  });

  it("bold-wrapped URL still formats and links", () => {
    const nodes = inline("**https://example.com**");
    expect(nodes[0]!.type).toBe("bold");
    const bold = nodes[0] as Extract<RichInlineNode, { type: "bold" }>;
    expect(bold.children[0]).toMatchObject({ type: "url", href: "https://example.com" });
  });

  it("e-mail addresses are not mentions", () => {
    expect(types(inline("napisz na ola@example.com"))).not.toContain("mention");
  });
});

describe("rich text parser — malformed input never breaks the text", () => {
  const malformed = [
    "**",
    "****",
    "*",
    "|||",
    "||||",
    "~~",
    "__",
    "unclosed **bold",
    "unclosed ||spoiler",
    "2 * 3 * 4",
    "username_underscore",
    "** **",
    "|| ||",
    "*a",
    "a * b",
    "~~strike",
    "__underline",
    "`unclosed code",
    "[broken](link",
    "https://",
    "#",
    "@",
    ">>>",
    ">",
    "-",
  ];
  it.each(malformed)("%j renders as its literal text", (source) => {
    expect(() => parseRichText(source)).not.toThrow();
    // Plain text preserves the source characters (block markers aside).
    const plain = richTextToPlainText(source);
    if (!source.startsWith(">") && source !== "-") {
      expect(plain).toBe(source);
    }
  });

  it("long text parses completely", () => {
    const source = Array.from({ length: 500 }, (_, i) => `**post ${i}** ||sekret ${i}|| #tag${i}`).join("\n\n");
    const blocks = parseRichText(source);
    expect(blocks).toHaveLength(500);
    expect(richTextToPlainText(source)).not.toContain("sekret");
  });

  it("adversarial delimiter soup terminates with text preserved", () => {
    const source = "**a __b ||c ~~d *e ".repeat(400);
    const plain = richTextToPlainText(source, { spoilerPlaceholder: null });
    expect(plain.length).toBeGreaterThan(0);
    expect(() => parseRichText("*".repeat(5000))).not.toThrow();
    expect(() => parseRichText("||".repeat(2000))).not.toThrow();
  });
});

describe("rich text plain text / snippets", () => {
  it("spoilers are redacted by default, visible only on opt-out", () => {
    expect(richTextToPlainText("a ||secret|| b")).toBe("a ••• b");
    expect(richTextToPlainText("a ||secret|| b", { spoilerPlaceholder: "[spoiler]" })).toBe(
      "a [spoiler] b",
    );
    expect(richTextToPlainText("a ||secret|| b", { spoilerPlaceholder: null })).toBe("a secret b");
  });

  it("snippet collapses whitespace, truncates and redacts", () => {
    expect(richTextSnippet("**Bold**\n\n||secret||  text", { maxLength: 12 })).toBe("Bold ••• te…");
  });

  it("parseRichInline handles a fragment", () => {
    expect(types(parseRichInline("a **b** c"))).toEqual(["text", "bold", "text"]);
  });
});
