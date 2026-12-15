import assert from "node:assert/strict";
import test from "node:test";
import { assetsFor, extractPage, readerUrl } from "./reader";

test("reader permits only HTTPS domain names without credentials or custom ports", () => {
  for (const raw of ["http://example.org", "https://127.0.0.1", "https://[::1]", "https://localhost", "https://example.org:8080", "https://user@example.org", "file:///test"]) {
    assert.throws(() => readerUrl(raw));
  }
  assert.equal(readerUrl("https://example.org/#secret").href, "https://example.org/");
});

test("reader returns only passive text and safe link destinations", () => {
  const page = extractPage('<title>Title</title><p>Hello <b>world</b></p><script>hidden</script><img src="/pixel"><a href="/abc">Link</a><a href="javascript:void(0)">bad</a>', new URL("https://example.org"));
  assert.deepEqual(page.blocks, [{kind:"p",text:"Hello world"},{kind:"a",text:"Link",href:"https://example.org/abc"}]);
});

test("snapshot assets are same-origin HTTPS styles and scripts only", () => {
  const files = assetsFor(`
    <base href="https://other.example/"><link rel="stylesheet" href="/main.css">
    <script src="bundle.js"></script><script src="//other.example/lib.js"></script>
    <script src="https://127.0.0.1/x"></script><link rel="preload" href="/other">
    <script src="data:text/javascript,test"></script><script src="http://example.org/a"></script>
  `, new URL("https://example.org/path/"));
  assert.deepEqual([...files], [["https://example.org/main.css", "stylesheet"], ["https://example.org/path/bundle.js", "script"]]);
  assert.equal(assetsFor(Array.from({length:40}, (_,i)=>`<script src="/${i}"></script>`).join(""), new URL("https://example.org")).size,16);
});
