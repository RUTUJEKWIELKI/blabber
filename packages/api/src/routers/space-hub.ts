import { usernameSchema } from "@blabber/auth/username";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { protectedProcedure, router } from "../index";
import { imageSchema, normalizeImage } from "../lib/conversation-images";
import { createSharedRateLimiter } from "../lib/rate-limit";
import {
  activeRoster,
  issueSpaceInvitation,
  lockManagedSpace,
  readSpaceInvitations,
  respondSpace,
  scope,
  spaceId,
} from "../lib/space-hub";

const viewer = z.strictObject({ viewerId: spaceId });
const target = viewer.extend({ spaceId });
const addressed = target.extend({
  username: z
    .string()
    .trim()
    .max(21)
    .transform((v) => v.replace(/^@/, ""))
    .pipe(usernameSchema),
});
const kind = z.enum(["avatar", "banner"]);
const invites = createSharedRateLimiter({
  name: "space-invite-write",
  limit: 25,
  windowMs: 86400000,
});
const changes = createSharedRateLimiter({
  name: "space-stewardship-write",
  limit: 45,
  windowMs: 60000,
});
const rosterReads = createSharedRateLimiter({
  name: "space-roster-read",
  limit: 60,
  windowMs: 60000,
});
const imageWrites = createSharedRateLimiter({
  name: "space-artwork-write",
  limit: 18,
  windowMs: 3600000,
});
const imageReads = createSharedRateLimiter({
  name: "space-artwork-read",
  limit: 180,
  windowMs: 60000,
});
const forbidden = () => {
  throw new TRPCError({ code: "FORBIDDEN" });
};
const limited = () => {
  throw new TRPCError({ code: "TOO_MANY_REQUESTS" });
};
const same = (me: string, claimed: string) => {
  if (me !== claimed) forbidden();
};

export const spaceHubRouter = router({
  invitations: protectedProcedure.input(viewer).query(({ ctx, input }) => {
    same(ctx.session.user.id, input.viewerId);
    return readSpaceInvitations(ctx.db, input.viewerId);
  }),
  invite: protectedProcedure
    .input(addressed)
    .mutation(async ({ ctx, input }) => {
      same(ctx.session.user.id, input.viewerId);
      if (!(await invites.allow(input.viewerId))) limited();
      return ctx.db.$transaction((tx) =>
        issueSpaceInvitation(tx, input.viewerId, input.spaceId, input.username),
      );
    }),
  respond: protectedProcedure
    .input(target.extend({ action: z.enum(["accept", "decline", "leave"]) }))
    .mutation(async ({ ctx, input }) => {
      same(ctx.session.user.id, input.viewerId);
      if (!(await changes.allow(input.viewerId))) limited();
      return ctx.db.$transaction((tx) =>
        respondSpace(tx, input.viewerId, input.spaceId, input.action),
      );
    }),
  roster: protectedProcedure
    .input(target.extend({ after: spaceId.optional() }))
    .query(async ({ ctx, input }) => {
      same(ctx.session.user.id, input.viewerId);
      if (!(await rosterReads.allow(input.viewerId))) limited();
      return ctx.db.$transaction(
        async (tx) => {
          if ((await scope(tx, input.viewerId, input.spaceId)) !== "owner")
            forbidden();
          // Owners see accepted members only. Pending invitations reveal no
          // account existence, private preference, rejection or blocking decision.
          return activeRoster(tx, input.viewerId, input.spaceId, input.after);
        },
        { isolationLevel: "RepeatableRead" },
      );
    }),
  member: protectedProcedure
    .input(
      target.extend({
        userId: spaceId,
        action: z.enum(["moderator", "member", "remove"]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      same(ctx.session.user.id, input.viewerId);
      if (!(await changes.allow(input.viewerId))) limited();
      return ctx.db.$transaction(async (tx) => {
        await lockManagedSpace(tx, input.spaceId, input.viewerId);
        if (
          (await scope(tx, input.viewerId, input.spaceId)) !== "owner" ||
          input.userId === input.viewerId
        )
          forbidden();
        if (input.action !== "remove")
          await scope(tx, input.userId, input.spaceId);
        const result = await tx.spaceMembership.updateMany({
          where: {
            spaceId: input.spaceId,
            userId: input.userId,
            status: "active",
          },
          data:
            input.action === "remove"
              ? { status: "closed", role: "member" }
              : { role: input.action },
        });
        if (!result.count) throw new TRPCError({ code: "NOT_FOUND" });
        return { ok: true };
      });
    }),
  // A recipient-facing withdrawal takes an address rather than listing who
  // received an invitation; the owner gets the same result in every case.
  withdraw: protectedProcedure
    .input(addressed)
    .mutation(async ({ ctx, input }) => {
      same(ctx.session.user.id, input.viewerId);
      if (!(await changes.allow(input.viewerId))) limited();
      return ctx.db.$transaction(async (tx) => {
        await lockManagedSpace(tx, input.spaceId, input.viewerId);
        if ((await scope(tx, input.viewerId, input.spaceId)) !== "owner")
          forbidden();
        await tx.spaceMembership.updateMany({
          where: {
            spaceId: input.spaceId,
            status: "pending",
            user: { username: input.username },
          },
          data: { status: "closed" },
        });
        return { ok: true };
      });
    }),
  announce: protectedProcedure
    .input(
      target.extend({
        text: z
          .string()
          .trim()
          .max(500)
          .refine((v) => !v.includes("\0")),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      same(ctx.session.user.id, input.viewerId);
      if (!(await changes.allow(input.viewerId))) limited();
      return ctx.db.$transaction(async (tx) => {
        await lockManagedSpace(tx, input.spaceId, input.viewerId, true);
        const role = await scope(tx, input.viewerId, input.spaceId);
        if (role !== "owner" && role !== "moderator") forbidden();
        await tx.space.update({
          where: { id: input.spaceId },
          data: { announcement: input.text || null },
          select: { id: true },
        });
        return { ok: true };
      });
    }),
  art: protectedProcedure
    .input(target.extend({ avatarOnly: z.boolean().optional() }))
    .query(async ({ ctx, input }) => {
      same(ctx.session.user.id, input.viewerId);
      if (!(await imageReads.allow(input.viewerId))) limited();
      return ctx.db.$transaction(
        async (tx) => {
          await scope(tx, input.viewerId, input.spaceId);
          const result = {
            avatar: null as string | null,
            banner: null as string | null,
          };
          if (input.avatarOnly) {
            const row = await tx.spaceArtwork.findUnique({
              where: {
                spaceId_kind: { spaceId: input.spaceId, kind: "avatar" },
              },
              select: { thumbnail: true },
            });
            if (row?.thumbnail && row.thumbnail.byteLength <= 16384)
              result.avatar = Buffer.from(row.thumbnail).toString("base64");
            return result;
          }
          const rows = await tx.spaceArtwork.findMany({
            where: { spaceId: input.spaceId },
            select: { kind: true, bytes: true },
          });
          for (const row of rows)
            if (
              (row.kind === "avatar" || row.kind === "banner") &&
              row.bytes.byteLength <= 262144
            )
              result[row.kind] = Buffer.from(row.bytes).toString("base64");
          return result;
        },
        { isolationLevel: "RepeatableRead" },
      );
    }),
  setArt: protectedProcedure
    .input(target.extend({ kind, image: imageSchema.nullable() }))
    .mutation(async ({ ctx, input }) => {
      same(ctx.session.user.id, input.viewerId);
      if ((await scope(ctx.db, input.viewerId, input.spaceId)) !== "owner")
        forbidden();
      if (!(await imageWrites.allow(input.viewerId))) limited();
      const bytes =
        input.image &&
        new Uint8Array(await normalizeImage(input.image, input.kind));
      // Directory tiles read only a miniature derived from sanitized WebP,
      // never both the full avatar and banner for every card on the page.
      const thumbnail =
        bytes && input.kind === "avatar"
          ? new Uint8Array(
              await (
                await import("sharp")
              )
                .default(bytes)
                .resize(64, 64, { fit: "cover" })
                .webp({ quality: 72 })
                .toBuffer(),
            )
          : null;
      return ctx.db.$transaction(async (tx) => {
        await lockManagedSpace(tx, input.spaceId, input.viewerId);
        if ((await scope(tx, input.viewerId, input.spaceId)) !== "owner")
          forbidden();
        const key = { spaceId: input.spaceId, kind: input.kind };
        if (bytes)
          await tx.spaceArtwork.upsert({
            where: { spaceId_kind: key },
            create: { ...key, bytes, thumbnail },
            update: { bytes, thumbnail },
            select: { kind: true },
          });
        else await tx.spaceArtwork.deleteMany({ where: key });
        return { ok: true };
      });
    }),
});
