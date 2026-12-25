import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { chatRouter } from "./chat";

const conversationId = "synthetic-group";
const viewerId = "synthetic-reader";
const peerId = "synthetic-peer";

function fixture(status = "active") {
  const expiry = new Date(Date.now() - 3_600_000);
  const future = new Date(Date.now() + 3_600_000);
  const sample = {
    sender: { id: peerId, name: "Synthetic author" },
    senderId: peerId,
    conversationId,
    createdAt: new Date(),
    deletedAt: null as Date | null,
    scheduledAt: null as Date | null,
    expiresAt: null as Date | null,
    content: "https://example.test/",
    mediaName: "synthetic.txt",
    mediaUrl: "https://example.test/synthetic.txt",
    mediaType: "file",
    replyTo: null as { id: string; content: string; senderId: string; conversationId: string; scheduledAt: Date | null; expiresAt: Date | null } | null,
  };
  const rows = [
    { ...sample, id: "visible", replyTo: { ...sample, id: "hidden-reply", scheduledAt: future } },
    { ...sample, id: "author-scheduled", senderId: viewerId, scheduledAt: future,
      replyTo: { ...sample, id: "expired-reply", expiresAt: expiry } },
    { ...sample, id: "published", scheduledAt: expiry,
      replyTo: { ...sample, id: "visible-reply" } },
    { ...sample, id: "not-published", scheduledAt: future },
    { ...sample, id: "expired", expiresAt: expiry },
    { ...sample, id: "expired-author", senderId: viewerId, expiresAt: expiry },
    { ...sample, id: "deleted", deletedAt: expiry },
  ];
  let query: unknown;
  let attachmentReads: string[] = [];
  const db = {
    user: { findUnique: async () => ({ suspendedUntil: null }) },
    conversationParticipant: {
      findUnique: async () => status === "missing" ? null : { status, role: "member" },
    },
    message: {
      // Deliberately return unfiltered fixture rows to check the
      // independent response guard as well as the database predicate.
      findMany: async (args: unknown) => { query = args; return rows; },
    },
    messageMeta: {
      findMany: async ({ where }: { where: { messageId: { in: string[] } } }) => {
        attachmentReads = where.messageId.in;
        return [];
      },
    },
  };
  return {
    api: chatRouter.createCaller({ db, session: { user: { username: "fixture_user", id: viewerId } } } as never),
    readQuery: () => query,
    readAttachmentIds: () => attachmentReads,
  };
}

describe("chat gallery visibility", () => {
  for (const kind of ["media", "files", "links"] as const) {
    test(`${kind} respects membership, scheduling, deletion and expiry`, async () => {
      const fx = fixture();
      const { items } = await fx.api.gallery({ conversationId, kind });
      assert.deepEqual(items.map(item => item.id), ["visible", "author-scheduled", "published"]);
      assert.deepEqual(fx.readAttachmentIds(), ["visible", "author-scheduled", "published"]);
      assert.equal(items[0]?.replyTo, null);
      assert.equal(items[1]?.replyTo, null);
      assert.equal(items[2]?.replyTo?.id, "visible-reply");

      const query = fx.readQuery() as { where: { deletedAt: unknown; conversation: unknown; AND: unknown } };
      assert.equal(query.where.deletedAt, null);
      assert.deepEqual(query.where.conversation, {
        participants: { some: { userId: viewerId, status: "active" } },
      });
      const predicates = query.where.AND as [
        { OR: [unknown, { expiresAt: { gt: Date } }] },
        { OR: [unknown, { scheduledAt: { lte: Date } }, { senderId: string }] },
        { OR: unknown[] },
      ];
      assert.ok(predicates[0].OR[1].expiresAt.gt instanceof Date);
      assert.ok(predicates[1].OR[1].scheduledAt.lte instanceof Date);
      assert.equal(predicates[1].OR[2].senderId, viewerId);
      assert.deepEqual(predicates[2].OR[0], {conversation:{plaintextWritesClosed:false,nativeMlsCutover:{is:null},nativeMlsRequired:{is:null},nativeMlsExistingRequired:{is:null},OR:[
        {participants:{some:{userId:viewerId,status:"active"}}},
        {type:"dm",participants:{some:{userId:viewerId,status:"request"}}},
        {type:"channel",isPublic:true},
      ]}});
      assert.deepEqual(predicates[2].OR[1], {conversation:{plaintextWritesClosed:true,nativeMlsCutover:{is:null},nativeMlsRequired:{is:null},nativeMlsExistingRequired:{is:null},secureConversation:{is:{archiveClosedAt:{not:null},archiveMemberIds:{has:viewerId}}},participants:{some:{userId:viewerId,status:"active"}}}});
    });
  }

  test("nonmembers, removed members and pending members cannot read gallery rows", async () => {
    for (const status of ["missing", "left", "removed", "request", "invited"]) {
      const fx = fixture(status);
      await assert.rejects(fx.api.gallery({ conversationId, kind: "media" }), { code: "FORBIDDEN" });
      assert.equal(fx.readQuery(), undefined);
      assert.deepEqual(fx.readAttachmentIds(), []);
    }
  });
});
