import { describe, expect, it } from "vitest";

import {
  estimateMessageHeight,
  messageStatus,
  reconcileMessages,
  reconnectDelayMs,
  windowRange,
} from "./chat-sync";
import { qrMatrix, qrSvg } from "./qr";

describe("reconnectDelayMs", () => {
  it("doubles from 1s and caps at 30s (no jitter at random=0.5)", () => {
    const mid = () => 0.5;
    expect(reconnectDelayMs(0, mid)).toBe(1000);
    expect(reconnectDelayMs(1, mid)).toBe(2000);
    expect(reconnectDelayMs(3, mid)).toBe(8000);
    expect(reconnectDelayMs(20, mid)).toBe(30_000);
  });

  it("jitter stays within ±20%", () => {
    expect(reconnectDelayMs(2, () => 0)).toBe(3200);
    expect(reconnectDelayMs(2, () => 1)).toBe(4800);
  });
});

describe("reconcileMessages", () => {
  const at = (minute: number) => `2026-12-15T12:${String(minute).padStart(2, "0")}:00Z`;
  it("server row replaces its optimistic twin by clientMessageId", () => {
    const server = [{ id: "m1", clientMessageId: "c1", createdAt: at(1) }];
    const optimistic = [
      { id: "local-c1", clientMessageId: "c1", createdAt: at(1) },
      { id: "local-c2", clientMessageId: "c2", createdAt: at(2) },
    ];
    expect(reconcileMessages(server, optimistic).map((m) => m.id)).toEqual(["m1", "local-c2"]);
  });

  it("does not reconcile another participant's equal client receipt", () => {
    const mine = { id: "local", senderId: "alice", clientMessageId: "same", createdAt: at(1) };
    const peer = { ...mine, id: "server-peer", senderId: "bob" };
    expect(reconcileMessages([peer], [mine])).toHaveLength(2);
    expect(reconcileMessages([peer, { ...mine, id: "server-own" }], [mine]).map(row => row.id))
      .toEqual(["server-own", "server-peer"]);
  });

  it("dedupes by id and sorts chronologically", () => {
    const server = [
      { id: "m2", createdAt: at(2) },
      { id: "m1", createdAt: at(1) },
      { id: "m2", createdAt: at(2) },
    ];
    expect(reconcileMessages(server, []).map((m) => m.id)).toEqual(["m1", "m2"]);
  });

  it("orders same-timestamp rows deterministically by id", () => {
    const server = [
      { id: "m9", createdAt: at(1) },
      { id: "m3", createdAt: at(1) },
    ];
    const optimistic = [{ id: "local-a", clientMessageId: "ca", createdAt: at(1) }];
    expect(reconcileMessages(server, optimistic).map((m) => m.id)).toEqual([
      "local-a",
      "m3",
      "m9",
    ]);
    expect(reconcileMessages([...server].reverse(), optimistic).map((m) => m.id)).toEqual([
      "local-a",
      "m3",
      "m9",
    ]);
  });
});

describe("messageStatus", () => {
  const createdAt = "2026-12-15T12:00:00Z";
  it("optimistic states win", () => {
    expect(messageStatus({ createdAt, optimistic: "sending", others: [] })).toBe("sending");
    expect(messageStatus({ createdAt, optimistic: "error", others: [] })).toBe("error");
  });
  it("sent → delivered → read from watermarks", () => {
    expect(messageStatus({ createdAt, others: [{}] })).toBe("sent");
    expect(
      messageStatus({ createdAt, others: [{ lastDeliveredAt: "2026-12-15T12:00:05Z" }] }),
    ).toBe("delivered");
    expect(
      messageStatus({
        createdAt,
        others: [
          { lastDeliveredAt: "2026-12-15T12:00:05Z" },
          { lastReadAt: "2026-12-15T12:01:00Z" },
        ],
      }),
    ).toBe("read");
    expect(
      messageStatus({ createdAt, others: [{ lastReadAt: "2026-12-15T11:00:00Z" }] }),
    ).toBe("sent");
  });
});

describe("windowRange", () => {
  const heights = Array.from({ length: 100 }, () => 50);
  it("renders the visible slice plus overscan with spacers", () => {
    const range = windowRange({ heights, scrollTop: 1000, viewportHeight: 500, overscan: 5 });
    expect(range.start).toBe(15);
    expect(range.end).toBe(36);
    expect(range.topSpacer).toBe(750);
    expect(range.bottomSpacer).toBe(5000 - 1800);
  });
  it("clamps at both ends and handles empty history", () => {
    expect(windowRange({ heights, scrollTop: 0, viewportHeight: 500, overscan: 5 }).start).toBe(0);
    const bottom = windowRange({ heights, scrollTop: 4900, viewportHeight: 500, overscan: 5 });
    expect(bottom.end).toBe(100);
    expect(bottom.bottomSpacer).toBe(0);
    expect(windowRange({ heights: [], scrollTop: 0, viewportHeight: 500 })).toEqual({
      start: 0,
      end: 0,
      topSpacer: 0,
      bottomSpacer: 0,
    });
  });
  it("estimates taller rows for media and polls", () => {
    expect(estimateMessageHeight({ content: "hi" })).toBeLessThan(
      estimateMessageHeight({ content: "hi", mediaType: "image" }),
    );
    expect(estimateMessageHeight({ poll: {} })).toBeGreaterThan(150);
  });
});

describe("qr", () => {
  it("produces a square matrix with finder patterns", () => {
    const { size, modules } = qrMatrix("https://example.com/messages?invite=abc");
    expect(size).toBeGreaterThanOrEqual(21);
    expect(modules).toHaveLength(size);
    // Finder pattern corners are dark.
    expect(modules[0]?.[0]).toBe(true);
    expect(modules[0]?.[size - 1]).toBe(true);
    expect(modules[size - 1]?.[0]).toBe(true);
  });
  it("svg carries viewBox, path and escaped title", () => {
    const svg = qrSvg("https://example.com/x", 'Invite "link"');
    expect(svg).toContain("<svg");
    expect(svg).toContain("viewBox=");
    expect(svg).toContain("<path");
    expect(svg).not.toContain('"link"');
  });
  it("long invite URLs still encode (version grows)", () => {
    const long = `https://example.com/messages?invite=${"a".repeat(200)}`;
    expect(qrMatrix(long).size).toBeGreaterThan(qrMatrix("hi").size);
  });
});
