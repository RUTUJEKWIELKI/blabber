import { beforeEach, describe, expect, it } from "vitest";

import {
  iframeEmbedCode,
  postEmbedUrl,
  postShareUrl,
  profileShareUrl,
  scriptEmbedCode,
  shareTargets,
} from "./share";

const ORIGIN = "https://api.example.com";

describe("share helpers", () => {
  beforeEach(() => {
    window.localStorage.setItem("incommon:language", "en");
  });

  it("builds share URLs on the server origin, carrying the UI language", () => {
    expect(postShareUrl("abc 123", ORIGIN)).toBe("https://api.example.com/s/posts/abc%20123?lang=en");
    expect(profileShareUrl("@ola", ORIGIN)).toBe("https://api.example.com/s/users/ola?lang=en");
    expect(postEmbedUrl("p1", "dark", ORIGIN)).toBe("https://api.example.com/embed/posts/p1?theme=dark&lang=en");
  });

  it("builds encoded share intents for Facebook, X, Telegram, WhatsApp, LinkedIn and email", () => {
    const targets = shareTargets("https://api.example.com/s/posts/p1", "Cześć & cześć");
    const byId = Object.fromEntries(targets.map((t) => [t.id, t.href]));
    expect(byId.facebook).toContain("facebook.com/sharer/sharer.php?u=https%3A%2F%2F");
    expect(byId.x).toContain("twitter.com/intent/tweet?text=Cze%C5%9B%C4%87%20%26%20cze%C5%9B%C4%87");
    expect(byId.telegram).toContain("t.me/share/url?url=");
    expect(byId.whatsapp).toContain("wa.me/?text=");
    expect(byId.linkedin).toContain("linkedin.com/sharing/share-offsite/?url=");
    expect(byId.email.startsWith("mailto:?subject=")).toBe(true);
  });

  it("builds iframe and script embed codes with escaped attributes", () => {
    expect(iframeEmbedCode("https://api.example.com/embed/posts/p1?theme=auto", 'Post "x"')).toContain(
      'title="Post &quot;x&quot;"',
    );
    const code = scriptEmbedCode({
      postId: "p1",
      theme: "dark",
      shareUrl: "https://api.example.com/s/posts/p1",
      label: "Post on incommon",
      origin: ORIGIN,
    });
    expect(code).toContain('class="incommon-embed" data-post-id="p1" data-theme="dark"');
    expect(code).toContain('<script async src="https://api.example.com/embed.js"></script>');
  });
});
