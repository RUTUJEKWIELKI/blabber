import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { sanitizeProfileFields } from "../../../../packages/auth/src/profile-fields";
import { safeHttpUrl } from "./safe-url";
import { optionalEnumParam, optionalStringParam } from "./search-params";
import { isTypingTarget, useModal } from "./use-modal";

describe("search params never throw", () => {
  const schema = z.object({
    q: optionalStringParam(100),
    tab: optionalEnumParam(["a", "b"] as const),
  });
  it("truncates overlong values instead of failing the route", () => {
    expect(schema.parse({ q: "x".repeat(500) }).q).toHaveLength(100);
  });
  it("drops wrong-typed and unknown values", () => {
    expect(schema.parse({ q: 123, tab: "nope" })).toEqual({ q: undefined, tab: undefined });
    expect(schema.parse({ tab: "a" }).tab).toBe("a");
  });
});

describe("safeHttpUrl", () => {
  it("rejects scriptable and relative URLs", () => {
    expect(safeHttpUrl("javascript:alert(1)")).toBeNull();
    expect(safeHttpUrl("data:text/html,<script>")).toBeNull();
    expect(safeHttpUrl("//evil.example")).toBeNull();
    expect(safeHttpUrl("/local")).toBeNull();
    expect(safeHttpUrl(null)).toBeNull();
  });
  it("keeps http(s)", () => {
    expect(safeHttpUrl("https://example.com/x")).toBe("https://example.com/x");
    expect(safeHttpUrl(" http://example.com ")).toBe("http://example.com");
  });
});

function ModalHarness({ onClose }: { onClose: () => void }) {
  const [open, setOpen] = useState(false);
  const [, setTick] = useState(0);
  const ref = useModal(open, () => {
    onClose();
    setOpen(false);
  });
  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>open</button>
      <button type="button" onClick={() => setTick((n) => n + 1)}>rerender</button>
      {open && (
        <div ref={ref} role="dialog" aria-modal="true">
          <button type="button">first</button>
          <input aria-label="field" />
          <button type="button">last</button>
        </div>
      )}
    </div>
  );
}

describe("useModal", () => {
  it("locks scroll, traps tab, closes on escape and restores focus", () => {
    const onClose = vi.fn();
    render(<ModalHarness onClose={onClose} />);
    const opener = screen.getByText("open");
    opener.focus();
    fireEvent.click(opener);
    expect(document.body.style.overflow).toBe("hidden");
    expect(document.activeElement).toBe(screen.getByText("first"));
    screen.getByText("last").focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(screen.getByText("first"));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.body.style.overflow).toBe("");
    expect(document.activeElement).toBe(opener);
  });

  it("does not steal focus when the parent re-renders with a new onClose", () => {
    render(<ModalHarness onClose={() => undefined} />);
    fireEvent.click(screen.getByText("open"));
    const field = screen.getByLabelText("field");
    field.focus();
    fireEvent.click(screen.getByText("rerender"));
    expect(document.activeElement).toBe(field);
  });
});

describe("isTypingTarget", () => {
  it("detects inputs, textareas, selects and contenteditable", () => {
    const input = document.createElement("input");
    const div = document.createElement("div");
    expect(isTypingTarget(input)).toBe(true);
    expect(isTypingTarget(div)).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
});

describe("sanitizeProfileFields (Better Auth additionalFields)", () => {
  it("drops scriptable website/image and invalid username/gender/phone", () => {
    const out = sanitizeProfileFields({
      email: "a@example.com",
      website: "javascript:alert(1)",
      image: "data:image/svg+xml,<svg onload=alert(1)>",
      username: "Bad Name!",
      gender: "Whatever",
      phoneNumber: "call me",
    });
    expect(out).toEqual({ email: "a@example.com" });
  });
  it("normalizes valid values and caps lengths", () => {
    const out = sanitizeProfileFields({
      website: " https://example.com ",
      username: "Alice_1",
      bio: "x".repeat(500),
      gender: "Female",
    });
    expect(out.website).toBe("https://example.com");
    expect(out.username).toBe("alice_1");
    expect(out.bio).toHaveLength(160);
    expect(out.gender).toBe("Female");
  });
  it("drops under-13 date of birth", () => {
    const out = sanitizeProfileFields({ dateOfBirth: new Date() });
    expect(out).toEqual({});
  });
});
