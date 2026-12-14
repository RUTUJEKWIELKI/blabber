import { protectedProcedure, publicProcedure, router } from "../index";
import { notificationRouter } from "./notification";
import { postRouter } from "./post";
import { safetyRouter } from "./safety";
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
});
export type AppRouter = typeof appRouter;
