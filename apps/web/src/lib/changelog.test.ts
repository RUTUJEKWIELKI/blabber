import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CHANGELOG_URL, SOURCE_LABEL, changelogSources, fetchChangelog, localizeEntry } from "./changelog";
import { SUPPORTED_LANGUAGES } from "./preferences";

const source = readFileSync(resolve(import.meta.dirname, "../../public/changelog.json"), "utf8");

afterEach(() => vi.unstubAllGlobals());

describe("public changelog feed", () => {
  it("reads the shipped JSON anonymously and keeps stable IDs, UTC dates and complete translations", async () => {
    const get = vi.fn().mockResolvedValue(new Response(source));
    vi.stubGlobal("fetch", get);
    const signal = new AbortController().signal;
    const entries = await fetchChangelog(signal);
    expect(get).toHaveBeenCalledWith(CHANGELOG_URL, { credentials: "omit", signal });
    const dates = entries.map((entry) => entry.date);
    expect(dates).toEqual([...dates].sort().reverse());
    expect(new Set(entries.map((entry) => entry.id)).size).toBe(entries.length);
    expect(entries.map((entry) => entry.version)).toEqual(expect.arrayContaining(["0.1.0", "0.2.0", "0.3.0-beta"]));
    for (const entry of entries) {
      expect(Object.keys(entry.translations).sort()).toEqual([...SUPPORTED_LANGUAGES].sort());
      for (const language of SUPPORTED_LANGUAGES) {
        const { locale, notes } = localizeEntry(entry, language);
        expect(locale).toBe(language);
        expect(notes.items).toHaveLength(entry.translations.en.items.length);
        expect(notes.title.trim()).not.toBe("");
        expect(notes.items.every((item) => item.trim().length > 0)).toBe(true);
      }
    }
  });

  it("preserves historical permalinks, sources all eight archive days and distinguishes the first release", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(source)));
    const entries = await fetchChangelog();
    const archived = entries.filter((entry) => entry.date <= "2026-12-22");
    expect(Object.keys(SOURCE_LABEL).sort()).toEqual([...SUPPORTED_LANGUAGES].sort());
    expect(archived.map((entry) => entry.date)).toEqual([
      "2026-12-22", "2026-12-21", "2026-12-18", "2026-12-17",
      "2026-12-16", "2026-12-15", "2026-12-14", "2026-12-13",
    ]);
    for (const entry of archived) {
      const urls = changelogSources(entry).map((s) => s.href);
      expect(urls.length).toBeGreaterThan(0);
      expect(new Set(urls).size).toBe(urls.length);
      expect(urls.every((url) => /^https:\/\/github\.com\/RUTUJEKWIELKI\/blabber\/(?:pull\/[1-9]\d*|commit\/[a-f0-9]{40})$/.test(url))).toBe(true);
    }
    const first = archived.find((entry) => entry.id === "0.1.0")!;
    expect(changelogSources(first)[0].href).toContain("/commit/317ba3b");
    expect(first.translations.en.items.join(" ")).not.toMatch(/polls|six interface languages/i);
    const second = archived.find((entry) => entry.id === "0.2.0")!;
    expect(second.translations.en.items.join(" ")).toMatch(/polls/);
    const invitations = archived.find((entry) => entry.id === "2026-12-21")!;
    expect(changelogSources(invitations)).toContainEqual({ label: "#53", href: "https://github.com/RUTUJEKWIELKI/blabber/pull/53" });
  });

  it("rejects arbitrary URLs or abbreviated hashes in commit evidence", async () => {
    const data = JSON.parse(source);
    data.entries[0].commits = ["not-a-commit"];
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(data)));
    await expect(fetchChangelog()).rejects.toThrow();
  });

  it("uses English and the matching language tag when notes are not translated", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(source)));
    const [entry] = await fetchChangelog();
    expect(localizeEntry(entry, "unknown")).toEqual({ locale: "en", notes: entry.translations.en });
    expect(localizeEntry(entry, "pl").notes).toEqual(entry.translations.pl);
  });

  it.each([
    [new Response(null, { status: 404 })],
    [new Response("<!doctype html>")],
    [Response.json({ schemaVersion: 2, entries: [] })],
    [Response.json({ schemaVersion: 1, entries: [{ id: "incomplete" }] })],
  ])("rejects unsuccessful, malformed or unsupported feeds for the retry UI", async (response) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
    await expect(fetchChangelog()).rejects.toThrow();
  });
});
