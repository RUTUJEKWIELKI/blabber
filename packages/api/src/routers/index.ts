import { protectedProcedure, publicProcedure, router } from "../index";
import { accountRouter } from "./account";
import { adminRouter } from "./admin";
import { chatRouter } from "./chat";
import { etap1Router } from "./etap1";
import { extrasRouter } from "./extras";
import { liveRouter } from "./live";
import { notificationRouter } from "./notification";
import { postRouter } from "./post";
import { safetyRouter } from "./safety";
import { socialRouter } from "./social";
import { uniqueRouter } from "./unique";
import { uploadRouter } from "./upload";
import { userRouter } from "./user";

export const appRouter = router({
  healthCheck: publicProcedure.query(() => ({ status: "ok", version: "0.2.0", timestamp: new Date().toISOString() })),
  privateData: protectedProcedure.query(({ ctx }) => {
    return {
      message: "This is private",
      user: ctx.session.user,
    };
  }),
  post: postRouter,
  notification: notificationRouter,
  user: userRouter,
  safety: safetyRouter,
  upload: uploadRouter,
  chat: chatRouter,
  etap1: etap1Router,
  live: liveRouter,
  extras: extrasRouter,
  admin: adminRouter,
  unique: uniqueRouter,
  social: socialRouter,
  account: accountRouter,
});
export type AppRouter = typeof appRouter;
