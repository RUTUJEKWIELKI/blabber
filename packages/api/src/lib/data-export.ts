import { TRPCError } from "@trpc/server";

import {
  buildMediaManifest,
  normalizeFieldVisibility,
} from "./account";
import { writeAudit } from "./admin";
import { enqueueEmail } from "./email";
import { authorizedNotificationHistory } from "./notifications";
import { exportPostReferences } from "./post-export";
import { createSharedRateLimiter } from "./rate-limit";
import { assertStepUp, type StepUpSession } from "./step-up";

/**
 * Full data export (security audit 2026-12-22, item 12).
 *
 * The export is synchronous JSON, so every domain carries a generous
 * cap — but truncation is never silent: the manifest lists each
 * domain with its total row count, how many rows were exported, the
 * cap, and whether anything was cut or unavailable (e.g. a table
 * that is not migrated yet). Secrets and other people's private
 * content are omitted by design and named in the manifest's
 * `omitted` list with the reason.
 *
 * Both export procedures (account.exportData, safety.exportData) run
 * through runDataExport: step-up confirmation, a per-account rate
 * limit, an audit-log entry and an email notice to the account
 * address, so a stolen session cannot quietly exfiltrate the archive.
 */

export const EXPORT_CAPS = {
  posts: 10_000,
  messages: 10_000,
  stories: 2_000,
  notifications: 2_000,
  loginEvents: 1_000,
  default: 5_000,
} as const;

export type ExportDomainStatus = "ok" | "truncated" | "unavailable" | "redacted";

export type ExportDomainEntry = {
  domain: string;
  /** Total rows in the database, null when the count is unavailable. */
  total: number | null;
  exported: number;
  cap: number;
  truncated: boolean;
  status: ExportDomainStatus;
};

export type ExportManifest = {
  /** True only when every domain exported fully. */
  complete: boolean;
  domains: ExportDomainEntry[];
  omitted: Array<{ domain: string; reason: string }>;
};

const OMITTED: ExportManifest["omitted"] = [
  {
    domain: "credentials",
    reason:
      "Password hash, TOTP secret and backup codes, session tokens, bot token hashes and OAuth access/refresh tokens are never exported.",
  },
  {
    domain: "pushSubscriptions",
    reason:
      "Push endpoints and keys are capability URLs; only the subscription count is exported.",
  },
  {
    domain: "inviteAndShareTokens",
    reason:
      "Conversation invite tokens, bookmark/board/feed share tokens and the domain-verification token are omitted; the objects themselves are exported.",
  },
  {
    domain: "receivedMessages",
    reason:
      "Only messages you sent are exported; other people's messages stay in their accounts.",
  },
  {
    domain: "mediaBinaries",
    reason:
      "Media files are listed by URL in mediaManifest instead of being embedded.",
  },
  {
    domain: "ephemeral",
    reason:
      "Call signals, verification tokens, pending OAuth codes/requests and background jobs are short-lived operational data.",
  },
];

type DomainSpec = {
  key: string;
  model: string;
  where: (me: string) => Record<string, unknown>;
  select?: Record<string, unknown>;
  include?: Record<string, unknown>;
  orderBy?: Record<string, unknown> | Array<Record<string, unknown>>;
  cap?: number;
  transform?: (rows: any[], me: string) => any[];
};

const byCreatedDesc = { createdAt: "desc" } as const;

/**
 * Every user-owned domain in the schema that is safe to export.
 * Selects are explicit wherever a row also carries secrets or other
 * people's data; a missing model/table degrades to an "unavailable"
 * manifest entry instead of failing the whole export.
 */
const DOMAINS: DomainSpec[] = [
  {
    key: "messages", model: "message", cap: EXPORT_CAPS.messages,
    where: (me) => ({ senderId: me }), orderBy: byCreatedDesc,
    select: {
      id: true, conversationId: true, content: true, mediaUrl: true,
      mediaType: true, mediaName: true, replyToId: true, sticker: true,
      poll: true, editedAt: true, deletedAt: true, pinnedAt: true,
      scheduledAt: true, createdAt: true,
    },
  },
  {
    key: "stories", model: "story", cap: EXPORT_CAPS.stories,
    where: (me) => ({ userId: me }), orderBy: byCreatedDesc,
    select: { id: true, mediaUrl: true, text: true, background: true, createdAt: true, expiresAt: true },
  },
  {
    key: "storyMeta", model: "storyMeta",
    where: (me) => ({ authorId: me }), orderBy: byCreatedDesc,
    select: {
      storyId: true, audience: true, highlightId: true, archived: true,
      mediaType: true, createdAt: true,
    },
  },
  {
    key: "storyHighlights", model: "storyHighlight",
    where: (me) => ({ ownerId: me }), orderBy: byCreatedDesc,
    select: { id: true, title: true, coverUrl: true, createdAt: true },
  },
  {
    key: "storyInteractions", model: "storyInteraction",
    where: (me) => ({ userId: me }), orderBy: byCreatedDesc,
    select: { id: true, storyId: true, kind: true, value: true, createdAt: true },
  },
  {
    key: "postMeta", model: "postMetaSocial",
    where: (me) => ({ authorId: me }), orderBy: byCreatedDesc,
    select: {
      postId: true, visibility: true, kind: true, threadId: true,
      threadPosition: true, threadTotal: true, title: true, spoiler: true,
      contentWarning: true, replyPolicy: true, quotePolicy: true,
      language: true, discussionClosed: true, createdAt: true,
    },
  },
  {
    key: "postEditHistory", model: "postEditHistory",
    where: (me) => ({ post: { authorId: me } }), orderBy: byCreatedDesc,
    select: { id: true, postId: true, content: true, createdAt: true },
  },
  {
    key: "postCollaborations", model: "postCollaborator",
    where: (me) => ({ userId: me }), orderBy: byCreatedDesc,
    select: { postId: true, status: true, createdAt: true },
  },
  {
    key: "reposts", model: "repost",
    where: (me) => ({ userId: me }), orderBy: byCreatedDesc,
    select: { postId: true, createdAt: true },
  },
  {
    key: "pollVotes", model: "pollVote",
    where: (me) => ({ userId: me }), orderBy: byCreatedDesc,
    select: { postId: true, optionId: true, createdAt: true },
  },
  {
    key: "hiddenPosts", model: "hiddenPost",
    where: (me) => ({ userId: me }), orderBy: byCreatedDesc,
    select: { postId: true, createdAt: true },
  },
  {
    key: "bookmarkCollections", model: "bookmarkCollection",
    where: (me) => ({ userId: me }), orderBy: { createdAt: "asc" },
    select: { id: true, name: true, createdAt: true },
  },
  {
    key: "following", model: "follow",
    where: (me) => ({ followerId: me }), orderBy: byCreatedDesc,
    select: { followingId: true, createdAt: true },
  },
  {
    key: "followers", model: "follow",
    where: (me) => ({ followingId: me }), orderBy: byCreatedDesc,
    select: { followerId: true, createdAt: true },
  },
  {
    key: "followRequestsSent", model: "followRequest",
    where: (me) => ({ requesterId: me }), orderBy: byCreatedDesc,
    select: { targetId: true, createdAt: true },
  },
  {
    key: "followRequestsReceived", model: "followRequest",
    where: (me) => ({ targetId: me }), orderBy: byCreatedDesc,
    select: { requesterId: true, createdAt: true },
  },
  {
    key: "mutedUsers", model: "mutedUser",
    where: (me) => ({ muterId: me }), orderBy: byCreatedDesc,
    select: { mutedId: true, createdAt: true },
  },
  {
    key: "blockedUsers", model: "blockedUser",
    where: (me) => ({ blockerId: me }), orderBy: byCreatedDesc,
    select: { blockedId: true, createdAt: true },
  },
  {
    key: "followedHashtags", model: "followedHashtag",
    where: (me) => ({ userId: me }), orderBy: byCreatedDesc,
    select: { tag: true, createdAt: true },
  },
  {
    key: "friendships", model: "friendship",
    where: (me) => ({ OR: [{ userAId: me }, { userBId: me }] }),
    orderBy: byCreatedDesc,
    select: {
      id: true, userAId: true, userBId: true, requestedById: true,
      status: true, since: true, createdAt: true,
    },
  },
  {
    key: "friendLists", model: "friendList",
    where: (me) => ({ ownerId: me }), orderBy: byCreatedDesc,
    select: {
      id: true, name: true, createdAt: true,
      members: { select: { userId: true, addedAt: true } },
    },
  },
  {
    key: "conversations", model: "conversationParticipant", cap: 2_000,
    where: (me) => ({ userId: me }), orderBy: { joinedAt: "desc" },
    select: {
      conversationId: true, role: true, status: true, nickname: true,
      folder: true, archived: true, pinned: true, mutedUntil: true,
      lastReadAt: true, joinedAt: true, leftAt: true,
      conversation: {
        select: {
          id: true, type: true, name: true, description: true,
          isPublic: true, spaceId: true, createdById: true, createdAt: true,
        },
      },
    },
  },
  {
    key: "conversationJoinRequestsSent", model: "conversationJoinRequest",
    where: (me) => ({ inviterId: me }), orderBy: byCreatedDesc,
    select: { id: true, conversationId: true, recipientId: true, status: true, createdAt: true, expiresAt: true },
  },
  {
    key: "conversationJoinRequestsReceived", model: "conversationJoinRequest",
    where: (me) => ({ recipientId: me }), orderBy: byCreatedDesc,
    select: { id: true, conversationId: true, inviterId: true, status: true, createdAt: true, expiresAt: true },
  },
  {
    key: "messageReactions", model: "messageReaction",
    where: (me) => ({ userId: me }), orderBy: byCreatedDesc,
    select: { messageId: true, emoji: true, createdAt: true },
  },
  {
    key: "favoriteMessages", model: "favoriteMessage",
    where: (me) => ({ userId: me }), orderBy: byCreatedDesc,
    select: { messageId: true, createdAt: true },
  },
  {
    key: "callLogs", model: "callLog",
    where: (me) => ({ OR: [{ callerId: me }, { calleeId: me }] }),
    orderBy: { startedAt: "desc" },
    select: {
      id: true, conversationId: true, callerId: true, calleeId: true,
      kind: true, status: true, startedAt: true, endedAt: true,
    },
  },
  {
    key: "spacesOwned", model: "space",
    where: (me) => ({ ownerId: me }), orderBy: byCreatedDesc,
    select: { id: true, name: true, description: true, rules: true, createdAt: true },
  },
  {
    key: "boards", model: "board",
    where: (me) => ({ userId: me }), orderBy: byCreatedDesc,
    select: {
      id: true, name: true, description: true, kind: true, createdAt: true,
      items: {
        select: { id: true, postId: true, imageUrl: true, note: true, createdAt: true },
      },
    },
  },
  {
    key: "customFeeds", model: "customFeed",
    where: (me) => ({ userId: me }), orderBy: byCreatedDesc,
    select: { id: true, name: true, hashtags: true, words: true, authorIds: true, createdAt: true },
  },
  {
    key: "eventsOrganized", model: "event",
    where: (me) => ({ organizerId: me }), orderBy: byCreatedDesc,
    select: {
      id: true, title: true, description: true, location: true,
      startsAt: true, endsAt: true, imageUrl: true, createdAt: true,
    },
  },
  {
    key: "eventRsvps", model: "eventRsvp",
    where: (me) => ({ userId: me }), orderBy: byCreatedDesc,
    select: { eventId: true, status: true, createdAt: true },
  },
  {
    key: "liveRoomsHosted", model: "liveRoom",
    where: (me) => ({ hostId: me }), orderBy: byCreatedDesc,
    select: {
      id: true, title: true, isPublic: true, scheduledAt: true,
      startedAt: true, endedAt: true, createdAt: true,
    },
  },
  {
    key: "liveRoomMessages", model: "liveRoomMessage",
    where: (me) => ({ userId: me }), orderBy: byCreatedDesc,
    select: { id: true, roomId: true, content: true, reaction: true, createdAt: true },
  },
  {
    key: "note", model: "note",
    where: (me) => ({ userId: me }),
    select: { text: true, expiresAt: true, updatedAt: true },
  },
  {
    key: "dailyAnswers", model: "dailyAnswer",
    where: (me) => ({ userId: me }), orderBy: byCreatedDesc,
    select: { id: true, questionId: true, content: true, createdAt: true, updatedAt: true },
  },
  {
    key: "dailyQuestionProposals", model: "dailyQuestionProposal",
    where: (me) => ({ authorId: me }), orderBy: byCreatedDesc,
    select: { id: true, text: true, status: true, reviewNote: true, createdAt: true, reviewedAt: true },
  },
  {
    key: "journalEntries", model: "journalEntry",
    where: (me) => ({ userId: me }), orderBy: byCreatedDesc,
    select: {
      id: true, title: true, body: true, mood: true, entryDate: true,
      visibility: true, sharedWith: true, createdAt: true, updatedAt: true,
    },
  },
  {
    key: "guestbookEntriesAuthored", model: "guestbookEntry",
    where: (me) => ({ authorId: me }), orderBy: byCreatedDesc,
    select: { id: true, profileUserId: true, body: true, status: true, createdAt: true },
  },
  {
    key: "guestbookEntriesReceived", model: "guestbookEntry",
    where: (me) => ({ profileUserId: me }), orderBy: byCreatedDesc,
    select: { id: true, authorId: true, body: true, status: true, createdAt: true },
  },
  {
    key: "askQuestions", model: "askQuestion",
    where: (me) => ({ OR: [{ askerId: me }, { recipientId: me }] }),
    orderBy: byCreatedDesc,
    select: {
      id: true, askerId: true, recipientId: true, question: true,
      isAnonymous: true, status: true, answer: true, answeredAt: true,
      createdAt: true,
    },
    // An anonymous asker stays anonymous in the recipient's export.
    transform: (rows, me) =>
      rows.map((row) =>
        row.isAnonymous && row.recipientId === me && row.askerId !== me
          ? { ...row, askerId: null }
          : row,
      ),
  },
  {
    key: "commonPollsAuthored", model: "commonPoll",
    where: (me) => ({ authorId: me }), orderBy: byCreatedDesc,
    select: {
      id: true, question: true, mode: true, anonymous: true, closesAt: true,
      createdAt: true,
      options: { select: { id: true, label: true, position: true } },
    },
  },
  {
    key: "commonPollVotes", model: "commonPollVote",
    where: (me) => ({ userId: me }), orderBy: byCreatedDesc,
    select: { pollId: true, optionId: true, rank: true, createdAt: true },
  },
  {
    key: "challengesCreated", model: "challenge",
    where: (me) => ({ creatorId: me }), orderBy: byCreatedDesc,
    select: {
      id: true, title: true, description: true, unit: true,
      goalCount: true, startsAt: true, endsAt: true, createdAt: true,
    },
  },
  {
    key: "challengeParticipations", model: "challengeParticipant",
    where: (me) => ({ userId: me }), orderBy: { joinedAt: "desc" },
    select: { challengeId: true, progress: true, lastCheckinAt: true, joinedAt: true },
  },
  {
    key: "commonGoalsCreated", model: "commonGoal",
    where: (me) => ({ creatorId: me }), orderBy: byCreatedDesc,
    select: {
      id: true, title: true, description: true, interestSlug: true,
      targetDate: true, isPublic: true, createdAt: true,
    },
  },
  {
    key: "commonGoalMemberships", model: "commonGoalMember",
    where: (me) => ({ userId: me }), orderBy: { joinedAt: "desc" },
    select: { goalId: true, joinedAt: true },
  },
  {
    key: "goalCheckins", model: "goalCheckin",
    where: (me) => ({ userId: me }), orderBy: byCreatedDesc,
    select: { id: true, goalId: true, note: true, progress: true, createdAt: true },
  },
  {
    key: "projectsOwned", model: "project",
    where: (me) => ({ ownerId: me }), orderBy: byCreatedDesc,
    select: {
      id: true, title: true, description: true, skills: true, status: true,
      isPublic: true, lookingFor: true, coverUrl: true, createdAt: true,
    },
  },
  {
    key: "projectMemberships", model: "projectMember",
    where: (me) => ({ userId: me }), orderBy: { joinedAt: "desc" },
    select: { projectId: true, role: true, joinedAt: true },
  },
  {
    key: "projectApplications", model: "projectApplication",
    where: (me) => ({ userId: me }), orderBy: byCreatedDesc,
    select: {
      id: true, projectId: true, message: true, skills: true, status: true,
      decidedAt: true, createdAt: true,
    },
  },
  {
    key: "projectTasksCreated", model: "projectTask",
    where: (me) => ({ createdById: me }), orderBy: byCreatedDesc,
    select: {
      id: true, projectId: true, title: true, description: true,
      column: true, assigneeId: true, position: true, dueAt: true,
      createdAt: true,
    },
  },
  {
    key: "projectUpdatesAuthored", model: "projectUpdate",
    where: (me) => ({ authorId: me }), orderBy: byCreatedDesc,
    select: {
      id: true, projectId: true, title: true, body: true, mediaUrl: true,
      linkUrl: true, isPublic: true, createdAt: true,
    },
  },
  {
    key: "projectFilesAdded", model: "projectFile",
    where: (me) => ({ addedById: me }), orderBy: byCreatedDesc,
    select: { id: true, projectId: true, name: true, url: true, kind: true, createdAt: true },
  },
  {
    key: "timeCapsulesAuthored", model: "timeCapsule",
    where: (me) => ({ authorId: me }), orderBy: byCreatedDesc,
    select: {
      id: true, title: true, body: true, mediaUrls: true, audioUrl: true,
      opensAt: true, openedAt: true, createdAt: true,
    },
  },
  {
    key: "capsuleReceipts", model: "capsuleRecipient",
    where: (me) => ({ userId: me }),
    select: { capsuleId: true, notifiedAt: true, openedSeenAt: true },
  },
  {
    key: "stickerPacksOwned", model: "stickerPack",
    where: (me) => ({ ownerId: me }), orderBy: byCreatedDesc,
    select: {
      id: true, name: true, description: true, isPublic: true, createdAt: true,
      stickers: {
        select: { id: true, imageUrl: true, emoji: true, position: true, createdAt: true },
      },
    },
  },
  {
    key: "stickerPackInstalls", model: "stickerPackInstall",
    where: (me) => ({ userId: me }), orderBy: byCreatedDesc,
    select: { packId: true, createdAt: true },
  },
  {
    key: "interests", model: "userInterest",
    where: (me) => ({ userId: me }), orderBy: byCreatedDesc,
    select: { slug: true, createdAt: true },
  },
  {
    key: "customInterests", model: "customInterest",
    where: (me) => ({ ownerId: me }), orderBy: byCreatedDesc,
    select: { id: true, label: true, slug: true, createdAt: true },
  },
  {
    key: "savedSearches", model: "savedSearch",
    where: (me) => ({ userId: me }), orderBy: byCreatedDesc,
    select: {
      id: true, name: true, query: true, filters: true, alertEnabled: true,
      createdAt: true, updatedAt: true,
    },
  },
  {
    key: "searchHistory", model: "searchHistory", cap: 1_000,
    where: (me) => ({ userId: me }), orderBy: byCreatedDesc,
    select: { id: true, query: true, createdAt: true },
  },
  {
    key: "reportsFiled", model: "report",
    where: (me) => ({ reporterId: me }), orderBy: byCreatedDesc,
    select: {
      id: true, postId: true, reason: true, details: true, createdAt: true,
      review: { select: { status: true, action: true } },
    },
  },
  {
    key: "appeals", model: "appeal",
    where: (me) => ({ userId: me }), orderBy: byCreatedDesc,
    select: {
      id: true, kind: true, subject: true, body: true, status: true,
      reviewNote: true, reviewedAt: true, createdAt: true,
    },
  },
  {
    key: "warningsReceived", model: "userWarning",
    where: (me) => ({ userId: me }), orderBy: byCreatedDesc,
    select: { id: true, reason: true, createdAt: true },
  },
  {
    key: "userBadges", model: "userBadge",
    where: (me) => ({ userId: me }), orderBy: byCreatedDesc,
    select: {
      note: true, createdAt: true,
      badge: { select: { slug: true, name: true } },
    },
  },
  {
    key: "feedbackSubmitted", model: "feedback",
    where: (me) => ({ userId: me }), orderBy: byCreatedDesc,
    select: {
      id: true, category: true, message: true, pagePath: true, status: true,
      createdAt: true,
    },
  },
  {
    key: "communityGamesOwned", model: "communityGame",
    where: (me) => ({ ownerId: me }), orderBy: byCreatedDesc,
    select: {
      id: true, title: true, description: true, url: true,
      publishedUrl: true, status: true, createdAt: true,
    },
  },
  {
    key: "communityGameReportsFiled", model: "communityGameReport",
    where: (me) => ({ reporterId: me }), orderBy: byCreatedDesc,
    select: { gameId: true, reason: true, createdAt: true },
  },
  {
    key: "communityInvitesIssued", model: "communityInvite",
    where: (me) => ({ issuerId: me }), orderBy: byCreatedDesc,
    select: {
      id: true, recipientId: true, aurora: true, createdAt: true,
      expiresAt: true, revokedAt: true, acceptedAt: true,
    },
  },
  {
    key: "sessions", model: "session",
    where: (me) => ({ userId: me }), orderBy: byCreatedDesc,
    select: { id: true, ipAddress: true, userAgent: true, createdAt: true, expiresAt: true },
  },
  {
    key: "loginEvents", model: "loginEvent", cap: EXPORT_CAPS.loginEvents,
    where: (me) => ({ userId: me }), orderBy: byCreatedDesc,
    select: {
      id: true, ipAddress: true, userAgent: true, isNewDevice: true,
      seenAt: true, createdAt: true,
    },
  },
  {
    key: "connectedAccounts", model: "account",
    where: (me) => ({ userId: me }), orderBy: byCreatedDesc,
    select: {
      providerId: true, accountId: true, scope: true,
      createdAt: true, updatedAt: true,
    },
  },
  {
    key: "passkeys", model: "passkey",
    where: (me) => ({ userId: me }), orderBy: byCreatedDesc,
    select: { id: true, name: true, deviceType: true, backedUp: true, createdAt: true },
  },
  {
    key: "botTokens", model: "botToken",
    where: (me) => ({ ownerId: me }), orderBy: byCreatedDesc,
    select: {
      id: true, name: true, scopes: true, oauthAppId: true,
      createdAt: true, expiresAt: true,
    },
  },
  {
    key: "botAccounts", model: "botAccount",
    where: (me) => ({ ownerId: me }), orderBy: byCreatedDesc,
    select: {
      id: true, handle: true, name: true, bio: true, enabled: true,
      tokenExpiresAt: true, createdAt: true, updatedAt: true,
    },
  },
  {
    key: "botOAuthApps", model: "botOAuthApp",
    where: (me) => ({ ownerId: me }), orderBy: byCreatedDesc,
    select: { id: true, name: true, redirectUri: true, createdAt: true },
  },
  {
    key: "botTokenIncidents", model: "botTokenIncident",
    where: (me) => ({ ownerId: me }), orderBy: byCreatedDesc,
    select: { id: true, kind: true, source: true, reference: true, createdAt: true },
  },
  {
    key: "accountDeletionRequests", model: "accountDeletion",
    where: (me) => ({ userId: me }), orderBy: { requestedAt: "desc" },
    select: {
      id: true, requestedAt: true, deleteAfter: true,
      cancelledAt: true, completedAt: true,
    },
  },
  {
    key: "adminAuditLog", model: "adminAuditLog", cap: 2_000,
    where: (me) => ({ actorId: me }), orderBy: byCreatedDesc,
    select: {
      id: true, action: true, targetType: true, targetId: true,
      details: true, createdAt: true,
    },
  },
  {
    key: "profileMeta", model: "profileMeta",
    where: (me) => ({ userId: me }),
    select: {
      layout: true, aboutMe: true, favoriteMusic: true, featuredMedia: true,
      colorTheme: true, pronouns: true, interestsSection: true,
      guestbookEnabled: true, domain: true, domainVerifiedAt: true,
      createdAt: true, updatedAt: true,
    },
  },
  {
    key: "contentPreference", model: "contentPreference",
    where: (me) => ({ userId: me }),
    select: { display: true, recommendations: true },
  },
  {
    key: "feedPreference", model: "feedPreference",
    where: (me) => ({ userId: me }),
    select: { languages: true, more: true, less: true },
  },
  {
    key: "notificationPref", model: "notificationPref",
    where: (me) => ({ userId: me }),
    select: {
      quietStartMin: true, quietEndMin: true, weeklyDigest: true,
      digestDay: true, groupByType: true, quickReplies: true, updatedAt: true,
    },
  },
  {
    key: "notificationSnoozes", model: "notificationSnooze",
    where: (me) => ({ userId: me }), orderBy: byCreatedDesc,
    select: { notificationId: true, snoozedUntil: true, createdAt: true },
  },
  {
    key: "threadMutes", model: "threadMute",
    where: (me) => ({ userId: me }), orderBy: byCreatedDesc,
    select: { threadKey: true, createdAt: true },
  },
  {
    key: "mediaPref", model: "mediaPref",
    where: (me) => ({ userId: me }),
    select: {
      autoplay: true, dataSaver: true, videoSpeed: true, captions: true,
      updatedAt: true,
    },
  },
  {
    key: "userPersonalization", model: "userPersonalization",
    where: (me) => ({ userId: me }),
    select: {
      theme: true, autoTheme: true, lightStartMin: true, darkStartMin: true,
      sidebar: true, defaultPage: true, hiddenModules: true,
      shortcuts: true, updatedAt: true,
    },
  },
  {
    key: "socialPrefs", model: "socialPrefs",
    where: (me) => ({ userId: me }),
    select: { birthdayReminders: true, updatedAt: true },
  },
  {
    key: "uniquePrefs", model: "userUniquePrefs",
    where: (me) => ({ userId: me }),
    select: {
      hideFromMatches: true, interestsVisibility: true, askWho: true,
      askAllowAnonymous: true, quietEnabled: true, quietHideStats: true,
      quietNoRecommendations: true, quietChronological: true,
      quietNoInfiniteScroll: true, quietStartMin: true, quietEndMin: true,
      quietDailyLimitMin: true, updatedAt: true,
    },
  },
  {
    key: "liveDevicePreference", model: "liveDevicePreference",
    where: (me) => ({ userId: me }),
    select: {
      noiseSuppression: true, echoCancellation: true, autoGainControl: true,
      updatedAt: true,
    },
  },
  {
    key: "mapOptIn", model: "mapOptIn",
    where: (me) => ({ userId: me }),
    select: { region: true, visible: true, updatedAt: true },
  },
  {
    key: "betaTourState", model: "betaTourState",
    where: (me) => ({ userId: me }),
    select: { step: true, dismissedAt: true, completedAt: true, updatedAt: true },
  },
];

async function fetchDomain(
  db: any,
  spec: DomainSpec,
  me: string,
): Promise<{ rows: any[]; entry: ExportDomainEntry }> {
  const cap = spec.cap ?? EXPORT_CAPS.default;
  const model = db?.[spec.model];
  const unavailable: ExportDomainEntry = {
    domain: spec.key, total: null, exported: 0, cap,
    truncated: false, status: "unavailable",
  };
  if (!model?.findMany) return { rows: [], entry: unavailable };
  const where = spec.where(me);
  try {
    const [total, rows] = await Promise.all([
      model.count ? model.count({ where }).catch(() => null) : Promise.resolve(null),
      model.findMany({
        where,
        take: cap,
        ...(spec.orderBy ? { orderBy: spec.orderBy } : {}),
        ...(spec.select ? { select: spec.select } : {}),
        ...(spec.include ? { include: spec.include } : {}),
      }),
    ]);
    const exportedRows = spec.transform ? spec.transform(rows, me) : rows;
    const truncated = total !== null ? total > exportedRows.length : rows.length >= cap;
    return {
      rows: exportedRows,
      entry: {
        domain: spec.key,
        total,
        exported: exportedRows.length,
        cap,
        truncated,
        status: truncated ? "truncated" : "ok",
      },
    };
  } catch {
    // Pre-migration table or a domain the deployment does not have:
    // signal it in the manifest instead of failing the whole export.
    return { rows: [], entry: unavailable };
  }
}

export type DataExport = Record<string, unknown> & {
  exportedAt: string;
  profile: Record<string, unknown> | null;
  posts: any[];
  bookmarks: any[];
  likes: any[];
  notifications: any[];
  mediaManifest: Array<{ url: string; kind: string; sourceId?: string }>;
  manifest: ExportManifest;
};

export async function buildDataExport(db: any, me: string): Promise<DataExport> {
  const entries: ExportDomainEntry[] = [];
  const data: Record<string, unknown> = {};

  const profile = await db.user
    .findUnique({
      where: { id: me },
      select: {
        id: true, name: true, email: true, emailVerified: true, username: true,
        bio: true, website: true, city: true, country: true, region: true,
        image: true, bannerUrl: true, bannerStyle: true, dateOfBirth: true,
        gender: true, phoneNumber: true, isBusiness: true, isPrivate: true,
        statusText: true, profileLinks: true, birthdayDay: true,
        birthdayMonth: true, showBirthday: true, mutedWords: true,
        musicStatus: true, chatWhoCanMessage: true, chatWhoCanCall: true,
        chatWhoCanInvite: true, chatReadReceipts: true, chatShowActivity: true,
        role: true, verified: true, twoFactorEnabled: true,
        createdAt: true, updatedAt: true,
      },
    })
    .catch(() => null);
  data.profile = profile;
  entries.push({
    domain: "profile", total: profile ? 1 : 0, exported: profile ? 1 : 0,
    cap: 1, truncated: false, status: profile ? "ok" : "unavailable",
  });

  const state = await db.accountState
    ?.findUnique({ where: { userId: me } })
    .catch(() => null);
  data.fieldVisibility = normalizeFieldVisibility(state?.fieldVisibility);
  data.deactivatedAt = state?.deactivatedAt ?? null;
  data.twoFactor = { enabled: Boolean(profile?.twoFactorEnabled) };

  // Posts/bookmarks/likes keep the reference redaction: the archive
  // holds the owner's entries, not renewed access to other people's
  // posts that are no longer readable.
  const [posts, bookmarks, likes] = await Promise.all([
    fetchDomain(db, {
      key: "posts", model: "post", cap: EXPORT_CAPS.posts,
      where: (id) => ({ authorId: id }), orderBy: byCreatedDesc,
      select: {
        id: true, content: true, parentId: true, quotedPostId: true,
        imageUrl: true, imageAlt: true, linkUrl: true, linkTitle: true,
        scheduledAt: true, pollEndsAt: true, viewCount: true, pinnedAt: true,
        createdAt: true, editedAt: true, deletedAt: true,
      },
    }, me),
    fetchDomain(db, {
      key: "bookmarks", model: "bookmark",
      where: (id) => ({ userId: id }), orderBy: byCreatedDesc,
      select: {
        postId: true, collectionId: true, note: true, tags: true,
        createdAt: true, collection: { select: { name: true } },
      },
    }, me),
    fetchDomain(db, {
      key: "likes", model: "like",
      where: (id) => ({ userId: id }), orderBy: byCreatedDesc,
      select: { postId: true, createdAt: true },
    }, me),
  ]);
  entries.push(posts.entry, bookmarks.entry, likes.entry);
  Object.assign(
    data,
    await exportPostReferences(db, me, posts.rows, bookmarks.rows, likes.rows),
  );

  const notifications = await fetchDomain(db, {
    key: "notifications", model: "notification", cap: EXPORT_CAPS.notifications,
    where: (id) => ({ recipientId: id }), orderBy: byCreatedDesc,
    select: {
      id: true, type: true, actorId: true, postId: true, readAt: true,
      createdAt: true,
    },
  }, me);
  entries.push(notifications.entry);
  data.notifications = await authorizedNotificationHistory(db, me, notifications.rows)
    .catch(() => notifications.rows);

  // Push subscriptions: count only, endpoints/keys are capabilities.
  const pushTotal = db.pushSubscription?.count
    ? await db.pushSubscription.count({ where: { userId: me } }).catch(() => null)
    : null;
  data.pushSubscriptions = { count: pushTotal };
  entries.push({
    domain: "pushSubscriptions", total: pushTotal, exported: 0, cap: 0,
    truncated: false, status: "redacted",
  });

  const fetched = await Promise.all(DOMAINS.map((spec) => fetchDomain(db, spec, me)));
  for (const [index, spec] of DOMAINS.entries()) {
    data[spec.key] = fetched[index]!.rows;
    entries.push(fetched[index]!.entry);
  }

  const messages = (data.messages ?? []) as any[];
  const stories = (data.stories ?? []) as any[];
  data.mediaManifest = buildMediaManifest([
    { url: profile?.image, kind: "avatar" },
    { url: profile?.bannerUrl, kind: "banner" },
    ...posts.rows.map((post: any) => ({
      url: post.imageUrl, kind: "post-image", sourceId: post.id,
    })),
    ...messages.map((message: any) => ({
      url: message.mediaUrl,
      kind: `message-${message.mediaType ?? "media"}`,
      sourceId: message.id,
    })),
    ...stories.map((story: any) => ({
      url: story.mediaUrl, kind: "story-media", sourceId: story.id,
    })),
  ]);
  entries.push({
    domain: "mediaManifest",
    total: (data.mediaManifest as unknown[]).length,
    exported: (data.mediaManifest as unknown[]).length,
    cap: 0, truncated: false, status: "ok",
  });

  const manifest: ExportManifest = {
    complete: entries.every((entry) => entry.status === "ok" || entry.status === "redacted"),
    domains: entries,
    omitted: OMITTED,
  };
  return { exportedAt: new Date().toISOString(), ...data, manifest } as DataExport;
}

/* ------------------------------------------------------------------ */
/* Guarded export entry point                                          */
/* ------------------------------------------------------------------ */

const exportBudget = createSharedRateLimiter({
  name: "data-export",
  limit: 5,
  windowMs: 60 * 60_000,
});

export type ExportContext = {
  db: any;
  session: StepUpSession & { user: { id: string; email?: string | null } };
  ip?: string | null;
};

/**
 * Step-up + rate limit + audit + email notice around buildDataExport.
 * The rate limit follows the global convention: contexts without an
 * IP are trusted in-process callers (tests/internal) and skip it; the
 * HTTP layer always sets ctx.ip. Step-up applies to every caller.
 */
export async function runDataExport(ctx: ExportContext): Promise<DataExport> {
  await assertStepUp(ctx.session);
  const me = ctx.session.user.id;
  if (ctx.ip && !(await exportBudget.allow(me))) {
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message: "Too many requests. Please try again later.",
    });
  }
  const archive = await buildDataExport(ctx.db, me);
  const truncatedDomains = archive.manifest.domains
    .filter((entry) => entry.truncated || entry.status === "unavailable")
    .map((entry) => entry.domain);
  if (ctx.db.adminAuditLog?.create) await writeAudit(ctx.db, {
    actorId: me,
    action: "account.export",
    targetType: "user",
    targetId: me,
    details: {
      complete: archive.manifest.complete,
      truncatedOrUnavailable: truncatedDomains,
      exportedRows: archive.manifest.domains.reduce(
        (sum, entry) => sum + entry.exported,
        0,
      ),
    },
  }).catch(() => undefined);
  const email = (archive.profile as { email?: string } | null)?.email ??
    ctx.session.user.email;
  if (email && ctx.db.job?.create) {
    await enqueueEmail(ctx.db, {
      to: email,
      subject: "Your incommon data export",
      kind: "data-export",
      text:
        "Hi,\n\nA copy of your incommon data was just exported from your account. " +
        "If this was not you, change your password and revoke other sessions in Settings right away.\n\n" +
        "The export file itself is only downloaded in the browser; it is never attached to email.",
    }).catch(() => undefined);
  }
  return archive;
}
