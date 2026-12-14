import { describe, expect, it } from "vitest";

import { passkeySectionState } from "./passkey-state";

describe("passkeySectionState (A13)", () => {
  it("never shows Add together with unavailable/loading/failed states", () => {
    expect(passkeySectionState({ supported: false, loaded: true, loadFailed: false }))
      .toBe("unsupported");
    expect(passkeySectionState({ supported: true, loaded: false, loadFailed: false }))
      .toBe("loading");
    expect(passkeySectionState({ supported: true, loaded: false, loadFailed: true }))
      .toBe("loadFailed");
    expect(passkeySectionState({ supported: true, loaded: true, loadFailed: false }))
      .toBe("ready");
  });
});
