import assert from "node:assert/strict";
import { test } from "node:test";

import { plainTextSnippet, richTextToPlainText, SPOILER_PLACEHOLDER } from "./text";

// Run with: pnpm --filter @blabber/api test

const P = SPOILER_PLACEHOLDER;

test("spoiler content is replaced, surrounding text kept", () => {
  assert.equal(richTextToPlainText("a ||secret|| b"), `a ${P} b`);
  assert.equal(richTextToPlainText("||first|| and ||second||"), `${P} and ${P}`);
  assert.equal(richTextToPlainText("a||secret||b"), `a${P}b`);
  assert.equal(richTextToPlainText("no spoiler here"), "no spoiler here");
});

test("nested spoilers redact as one, nothing inside leaks", () => {
  assert.equal(richTextToPlainText("x ||outer ||inner|| tail|| y"), `x ${P} y`);
  assert.equal(richTextToPlainText("||a ||b ||c|| d|| e||"), P);
  assert.equal(richTextToPlainText("||a||b||c||"), `${P}b${P}`);
});

test("unclosed spoiler fails closed: redacts to the end", () => {
  assert.equal(richTextToPlainText("before ||secret without end"), `before ${P}`);
  assert.equal(richTextToPlainText("||secret"), P);
  // Even when the unclosed spoiler sits inside closed formatting.
  assert.equal(richTextToPlainText("**bold ||secret** after"), `bold ${P} after`);
});

test("spoiler inside formatting and formatting inside spoiler", () => {
  assert.equal(richTextToPlainText("**||secret||**"), P);
  assert.equal(richTextToPlainText("||**bold secret**||"), P);
  assert.equal(richTextToPlainText("**bold ||secret|| tail**"), `bold ${P} tail`);
  assert.equal(richTextToPlainText("[||secret||](https://example.com)"), P);
});

test("markdown formatting markers are stripped from plain text", () => {
  assert.equal(
    richTextToPlainText("**bold** *italic* __under__ ~~strike~~ _ital_ ***both***"),
    "bold italic under strike ital both",
  );
  assert.equal(richTextToPlainText("**bold with *italic inside***"), "bold with italic inside");
  assert.equal(richTextToPlainText("`code` and [label](https://example.com)"), "code and label");
  assert.equal(richTextToPlainText("![alt text](https://example.com/x.png)"), "alt text");
  assert.equal(richTextToPlainText("# Heading\n> quoted\n- item one\n2. item two"), "Heading\nquoted\nitem one\nitem two");
  assert.equal(richTextToPlainText("see https://example.com/a_b now"), "see https://example.com/a_b now");
});

test("literal text stays literal: math, underscores, unclosed formatting", () => {
  assert.equal(richTextToPlainText("2 * 3 * 4"), "2 * 3 * 4");
  assert.equal(richTextToPlainText("username_underscore"), "username_underscore");
  assert.equal(richTextToPlainText("a || b"), "a || b");
  assert.equal(richTextToPlainText("**unclosed"), "**unclosed");
  assert.equal(richTextToPlainText("||||"), "||||");
});

test("code and escapes are literal, as the UI renders them visibly", () => {
  assert.equal(richTextToPlainText("`||not spoiler||`"), "||not spoiler||");
  assert.equal(richTextToPlainText("\\|\\|not spoiler\\|\\|"), "||not spoiler||");
  assert.equal(richTextToPlainText("```\n||code||\n```"), "||code||");
  // A real spoiler after a code span is still redacted.
  assert.equal(richTextToPlainText("`code` ||secret||"), `code ${P}`);
});

test("snippet collapses whitespace, truncates after redaction", () => {
  assert.equal(plainTextSnippet("line one\n\n  line   two"), "line one line two");
  assert.equal(plainTextSnippet("**bold** ||secret|| tail", 12), `bold ${P} ta…`);
  // Truncation can never cut into a spoiler: it is already a placeholder.
  const snippet = plainTextSnippet(`ok ||${"x".repeat(200)}||`, 20);
  assert.equal(snippet, `ok ${P}`);
  assert.ok(!snippet.includes("x"));
  assert.equal(plainTextSnippet("short", 120), "short");
  assert.equal(plainTextSnippet("||only secret||", 120), P);
});
