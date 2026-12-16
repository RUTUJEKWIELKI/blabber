// Test-only transport for the unbundled server. CI provides PostgreSQL,
// not Neon's WebSocket proxy. Keep the real Prisma adapter and SQL, but
// carry its wire bytes directly over one local TCP socket per connection.
import { connect } from "node:net";
import { neonConfig } from "@neondatabase/serverless";

const db = new URL(process.env.DATABASE_URL);
if (
  process.env.CI !== "true" || process.env.NODE_ENV !== "test" ||
  !["localhost", "127.0.0.1"].includes(db.hostname) ||
  db.pathname !== "/blabber_test" || db.username !== "blabber"
) {
  throw new Error("Expected the local CI database");
}

// Stock Postgres negotiates SCRAM; don't pipeline Neon's password packet.
neonConfig.pipelineConnect = false;
neonConfig.webSocketConstructor = class LocalSocket extends EventTarget {
  #socket;

  constructor() {
    super();
    this.#socket = connect({ host: "127.0.0.1", port: Number(db.port || 5432) });
    this.#socket.on("connect", () => this.dispatchEvent(new Event("open")));
    this.#socket.on("data", data => this.dispatchEvent(new MessageEvent("message", { data })));
    this.#socket.on("error", () => this.dispatchEvent(new Event("error")));
    this.#socket.on("close", () => this.dispatchEvent(new Event("close")));
  }

  send(bytes) {
    this.#socket.write(bytes);
  }

  close() {
    this.#socket.destroy();
  }
};
