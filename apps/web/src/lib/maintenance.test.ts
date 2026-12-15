import { describe, expect, it } from "vitest";
import { readMaintenance } from "./maintenance";

describe("Maintenance notices", () => {
  it("only recognises the server's maintenance response", async () => {
    expect(await readMaintenance(Response.json({ error: "maintenance" }))).toBeNull();
    expect(await readMaintenance(Response.json({ error: "unavailable" }, { status: 503 }))).toBeNull();
    expect(await readMaintenance(new Response("<html>", { status: 503 }))).toBeNull();
  });

  it("preserves the response for tRPC and trims the public message", async () => {
    const response = Response.json({ error: "maintenance", message: " Back soon " }, { status: 503 });
    expect(await readMaintenance(response)).toEqual({ message: "Back soon" });
    expect((await response.json()).error).toBe("maintenance");
  });

  it("falls back to the localised message when the server omits it", async () => {
    expect(await readMaintenance(Response.json({ error: "maintenance", message: null }, { status: 503 }))).toEqual({ message: "" });
  });
});
