import type { Session } from "@blabber/auth";
import type { Database } from "@blabber/db";

export type Context = {
  session: Session | null;
  db: Database;
};
