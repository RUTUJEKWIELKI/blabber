import assert from "node:assert/strict";
import { test } from "node:test";

import {
  contentHasHashtag,
  foldSearchText,
  parseSearchQuery,
  personMatchesSearch,
  postMatchesSearch,
} from "./search";

// Known content, mirroring the audit report: posts visible in the feed
// containing "test", plus a hashtag carrying one of them.
const posts = [
  { id: "1", content: "To jest test nowego feedu #test", author: { name: "Błażej Hucik", username: "rutujek" } },
  { id: "2", content: "TEST wielkimi literami", author: { name: "Ola Żółwik", username: "ola_z" } },
  { id: "3", content: "żółć gęślą jaźń, zażółć gęślą", author: { name: "Jan Kowalski", username: "janek" } },
  { id: "4", content: "Zobacz ten artykuł", author: { name: "Ewa Nowak", username: "ewa" }, linkUrl: "https://example.com/test-wydajnosci", linkTitle: "Test wydajności" },
  { id: "5", content: "testowanie oprogramowania #testowanie", author: { name: "Jan Kowalski", username: "janek" } },
  { id: "6", content: "zupełnie inny wpis o pogodzie", author: { name: "Ewa Nowak", username: "ewa" } },
];

const find = (query: string, hashtag?: string) =>
  posts.filter((post) => postMatchesSearch(post, parseSearchQuery(query), hashtag)).map((post) => post.id);

test("foldSearchText folds case and Polish diacritics", () => {
  assert.equal(foldSearchText("ŻÓŁĆ Gęślą Łódź"), "zolc gesla lodz");
  assert.equal(foldSearchText("  Błażej   Hucik "), "blazej hucik");
});

test("exact and partial phrase from the feed is found (A03)", () => {
  assert.deepEqual(find("test"), ["1", "2", "4", "5"]);
  assert.deepEqual(find("TEST"), ["1", "2", "4", "5"]);
  assert.deepEqual(find("tes"), ["1", "2", "4", "5"]);
  assert.deepEqual(find("nowego feedu"), ["1"]);
  // Words in another order / separated by other text still match.
  assert.deepEqual(find("feedu nowego"), ["1"]);
  assert.deepEqual(find("jest feedu"), ["1"]);
});

test("quoted phrase must be contiguous", () => {
  assert.deepEqual(find('"jest test"'), ["1"]);
  assert.deepEqual(find('"test jest"'), []);
});

test("diacritic-insensitive in both directions", () => {
  assert.deepEqual(find("zolc"), ["3"]);
  assert.deepEqual(find("ŻÓŁĆ"), ["3"]);
  assert.deepEqual(find("gesla jazn"), ["3"]);
  assert.deepEqual(find("blazej"), ["1"]);
  assert.deepEqual(find("BŁAŻEJ"), ["1"]);
});

test("hashtag matches the whole tag only", () => {
  assert.deepEqual(find("#test"), ["1"]);
  assert.deepEqual(find("", "test"), ["1"]);
  assert.deepEqual(find("", "#TEST"), ["1"]);
  assert.equal(contentHasHashtag("wpis #testowanie", "test"), false);
  assert.equal(contentHasHashtag("wpis #Test!", "test"), true);
});

test("username and display name find the author's posts", () => {
  assert.deepEqual(find("rutujek"), ["1"]);
  assert.deepEqual(find("@rutujek"), ["1"]);
  assert.deepEqual(find("kowalski"), ["3", "5"]);
  assert.deepEqual(find("from:@janek test"), ["5"]);
  assert.deepEqual(find("from:ewa"), ["4", "6"]);
});

test("posts with links are found by link url and title", () => {
  assert.deepEqual(find("wydajnosci"), ["4"]);
  assert.deepEqual(find("example.com"), ["4"]);
});

test("people match by folded name, username and bio", () => {
  const ola = { name: "Ola Żółwik", username: "ola_z", bio: "fotografia" };
  assert.equal(personMatchesSearch(ola, parseSearchQuery("zolwik")), true);
  assert.equal(personMatchesSearch(ola, parseSearchQuery("@ola_z")), true);
  assert.equal(personMatchesSearch(ola, parseSearchQuery("fotografia")), true);
  assert.equal(personMatchesSearch(ola, parseSearchQuery("kowalski")), false);
});

test("empty query parses to no terms", () => {
  assert.equal(parseSearchQuery("   ").hasTerms, false);
  assert.equal(parseSearchQuery("#test").hasTerms, true);
});

test("a complete handle means the exact account, not text, mentions, or a longer name", () => {
  const exact = parseSearchQuery("  @JANEK  ");
  assert.equal(exact.fromUsername, "janek");
  assert.equal(personMatchesSearch({ username: "janek" }, exact), true);
  assert.equal(personMatchesSearch({ username: "janek_2", name: "Janek", bio: "@janek" }, exact), false);
  assert.equal(postMatchesSearch({ content: "@janek", author: { username: "janek_2" } }, exact), false);
  assert.deepEqual(find("@JANek"), ["3", "5"]);
  assert.deepEqual(find("@ja"), ["3", "5"]);
  assert.deepEqual(find('"@janek"'), ["3", "5"]);
});

test("folded inclusive topic filters intersect with typed tags and preserve whole-tag matching", () => {
  const post = { content: "#Okno #Łódź".normalize("NFD") };
  assert.equal(postMatchesSearch(post, parseSearchQuery("#okno"), "lodz"), true);
  assert.equal(postMatchesSearch(post, parseSearchQuery("#Łódź".normalize("NFD")), "okno"), true);
  assert.equal(postMatchesSearch(post, parseSearchQuery("#okno"), "lod"), false);
  assert.equal(postMatchesSearch(post, parseSearchQuery("#different"), "lodz"), false);
});
