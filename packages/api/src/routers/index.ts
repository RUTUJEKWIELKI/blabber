import { protectedProcedure, publicProcedure, router } from "../index";
import { notificationRouter } from "./notification";
import { postRouter } from "./post";
import { userRouter } from "./user";

export const appRouter = router({
  healthCheck: publicProcedure.query(() => {
    return "OK";
  }),
  privateData: protectedProcedure.query(({ ctx }) => {
    return {
      message: "This is private",
      user: ctx.session.user,
    };
  }),
  post: postRouter,
  notification: notificationRouter,
  user: userRouter,
});
export type AppRouter = typeof appRouter;
