import { afterEach, describe, expect, it } from "vitest";

import { getAuthDestination } from "./auth-destination";
import { MESSAGE_SHARE_RESUME, readMessageShare, rememberMessageShare, takeMessageShare } from "./message-share";

const invite = "a".repeat(48);
const stickerPack = "f".repeat(36);

afterEach(() => sessionStorage.clear());

describe("message share continuation", () => {
  it("recognizes exact issued token lengths in old queries and the new fragment format", () => {
    expect(readMessageShare("/messages", "?invite=" + invite)).toMatchObject({ invite });
    expect(readMessageShare("/messages/", "?stickerPack=" + stickerPack, "#invite=" + invite)).toEqual({ invite, stickerPack });
    expect(readMessageShare("/messages", "", "stickerPack=" + stickerPack)).toMatchObject({ stickerPack });
  });

  it("drops malformed, duplicate, wrong-route and unrelated values", () => {
    expect(readMessageShare("/messages", "?invite=" + stickerPack)).toBeUndefined();
    expect(readMessageShare("/messages", "?stickerPack=" + invite)).toBeUndefined();
    expect(readMessageShare("/messages", "?invite=" + invite + "%0A")).toBeUndefined();
    expect(readMessageShare("/messages", "?invite=" + invite + "&invite=ignored")).toBeUndefined();
    expect(readMessageShare("/messages", "?invite=" + invite, "invite=ignored")).toBeUndefined();
    expect(readMessageShare("/messages/id", "?invite=" + invite)).toBeUndefined();
    expect(readMessageShare("/register", "?invite=" + invite)).toBeUndefined();
    expect(readMessageShare("/messages", "?tag=ignored&stickerPack=" + stickerPack)).toEqual({ invite: undefined, stickerPack });
  });

  it("permits only the token-free, first-party Messages marker as an auth destination", () => {
    expect(getAuthDestination(MESSAGE_SHARE_RESUME)).toBe(MESSAGE_SHARE_RESUME);
    expect(getAuthDestination(MESSAGE_SHARE_RESUME + "&invite=" + invite + "#ignored")).toBe(MESSAGE_SHARE_RESUME);
    expect(getAuthDestination("/messages?invite=" + invite)).toBe("/messages");
    expect(getAuthDestination("https://other.example" + MESSAGE_SHARE_RESUME)).toBe("/home");
    expect(getAuthDestination("//other.example" + MESSAGE_SHARE_RESUME)).toBe("/home");
    expect(getAuthDestination("/home?continueShare=pending")).toBe("/home");
    expect(getAuthDestination(MESSAGE_SHARE_RESUME + "&continueShare=duplicate")).toBe("/messages");
  });

  it("uses only one short-lived copy in the current tab and consumes it on return", () => {
    expect(rememberMessageShare({ invite, stickerPack }, 0)).toBe(true);
    expect(takeMessageShare(100)).toEqual({ invite, stickerPack });
    expect(takeMessageShare(100)).toBeUndefined();

    rememberMessageShare({ invite }, 0);
    expect(takeMessageShare(20 * 60_000)).toBeUndefined();
  });
});
