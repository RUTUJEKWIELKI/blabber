import { createAuth } from "@blabber/auth";
import { createPrismaClient } from "@blabber/db";

import { ENV } from "./env.server";

export const db = createPrismaClient(ENV);
export const auth = createAuth(ENV, db);
