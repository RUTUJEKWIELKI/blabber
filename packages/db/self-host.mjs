// Only preloaded by the self-host image. Never weaken a hosted Neon connection.
import { neonConfig } from "@neondatabase/serverless";

const db = new URL(process.env.DATABASE_URL);
if (db.protocol !== "postgresql:" || db.host !== "postgres:5432" ||
    db.pathname !== "/incommon" || db.username !== "incommon" || db.search || db.hash) {
  throw new Error("Expected the dedicated self-host database");
}

// This private network is internal to one Docker host. Prisma's migration
// engine connects directly, but PrismaNeon uses a WebSocket in the app.
neonConfig.wsProxy = "wsproxy:80/v1";
neonConfig.useSecureWebSocket = false;
neonConfig.pipelineConnect = false; // Stock Postgres negotiates SCRAM.
