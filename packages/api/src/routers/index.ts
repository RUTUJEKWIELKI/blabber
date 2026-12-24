import { publicProcedure, router } from "../index";
import { accountRouter } from "./account";
import { adminRouter } from "./admin";
import { betaRouter } from "./beta";
import { beta5Router } from "./beta5";
import { chatRouter } from "./chat";
import { communityGameReportsRouter } from "./community-game-reports";
import { communityGamesRouter } from "./community-games";
import { etap1Router } from "./etap1";
import { extrasRouter } from "./extras";
import { feedPreferencesRouter } from "./feed-preferences";
import { groupInvitationsRouter } from "./group-invitations";
import { liveRouter } from "./live";
import { monitoringRouter } from "./monitoring";
import { botAccountRouter } from "./bot-account";
import { botChatRouter } from "./botChat";
import { notificationRouter } from "./notification";
import { postRouter } from "./post";
import { safetyRouter } from "./safety";
import { spaceHubRouter } from "./space-hub";
import { socialRouter } from "./social";
import { uniqueRouter } from "./unique";
import { uploadRouter } from "./upload";
import { userRouter } from "./user";

export const appRouter = router({
  healthCheck: publicProcedure.query(() => ({ status: "ok", version: "0.2.0", timestamp: new Date().toISOString() })),
  post: postRouter,
  notification: notificationRouter,
  user: userRouter,
  safety: safetyRouter,
  upload: uploadRouter,
  chat: chatRouter,
  groupInvitations: groupInvitationsRouter,
  spaceHub: spaceHubRouter,
  communityGames: communityGamesRouter,
  communityGameReports: communityGameReportsRouter,
  etap1: etap1Router,
  live: liveRouter,
  extras: extrasRouter,
  feedPreferences: feedPreferencesRouter,
  admin: adminRouter,
  unique: uniqueRouter,
  social: socialRouter,
  account: accountRouter,
  beta: betaRouter,
  beta5: beta5Router,
  monitoring: monitoringRouter,
  botAccount: botAccountRouter,
  botChat: botChatRouter,
});
export type AppRouter = typeof appRouter;
