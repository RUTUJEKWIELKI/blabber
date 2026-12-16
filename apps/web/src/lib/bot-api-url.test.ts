import { describe, expect, it, vi } from "vitest";

import { getBotApiBaseUrl } from "./bot-api-url";
import { getServerOrigin } from "./server-url";

vi.mock("./server-url", () => ({ getServerOrigin: vi.fn() }));

describe("bot API base URL", () => {
  it.each(["https://api.example.test", "http://localhost:3000", "http://127.0.0.1", "http://[::1]:3000"])(
    "allows %s",
    (origin) => {
      vi.mocked(getServerOrigin).mockReturnValue(origin);
      expect(getBotApiBaseUrl()).toBe(origin + "/api/bots/v1");
    },
  );

  it.each([
    "not a URL", "http://api.example.test", "http://localhost.example.test", "ftp://localhost",
    "https://user:pass@example.test", "https://example.test/other", "https://example.test/?query",
    "https://example.test/#hash",
  ])("does not suggest sending a credential to %s", (origin) => {
    vi.mocked(getServerOrigin).mockReturnValue(origin);
    expect(getBotApiBaseUrl()).toBeNull();
  });
});
