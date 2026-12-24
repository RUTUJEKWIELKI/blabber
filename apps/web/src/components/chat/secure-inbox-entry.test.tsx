import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SecureInboxEntry } from "./secure-inbox-entry";
import { beginPrivateConversation } from "@/lib/e2ee/private-entry";
import { secureInboxCopy } from "@/lib/i18n/secure-inbox";

const fixture = vi.hoisted(() => ({ managed: false, cutover:false, homeserver: null as string | null }));
vi.mock("@/lib/e2ee/pilot-config", () => ({
  get conversationCutoverBuild(){return fixture.cutover;},
  get managedSecurePilot() { return fixture.managed; },
  pilotHomeserver: () => fixture.homeserver, SECURE_INBOX_PATH: "/secure-messages",
}));
afterEach(() => {fixture.managed=false;fixture.cutover=false; fixture.homeserver=null;});
describe("entry into the separate private inbox", () => {
  it.each([false,true])("fails closed in a misconfigured managed deployment (managed=%s)", managed => {
    fixture.managed=managed;
    const legacy=vi.fn(), load=vi.fn();
    render(<SecureInboxEntry language="en" />);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    beginPrivateConversation(legacy,load);
    if (managed) {expect(legacy).not.toHaveBeenCalled();expect(load).toHaveBeenCalledWith("/secure-messages");}
    else {expect(legacy).toHaveBeenCalledOnce();expect(load).not.toHaveBeenCalled();}
  });
  it("keeps the existing separate pilot link and ordinary creation when managed accounts are off", () => {
    fixture.homeserver="https://matrix.test";
    const copy=secureInboxCopy("en"), legacy=vi.fn(), load=vi.fn();
    render(<SecureInboxEntry language="en" />);
    expect(screen.getByRole("link",{name:copy.title})).toHaveAttribute("href","/secure-messages");
    expect(screen.getByRole("link",{name:copy.title})).toHaveAccessibleDescription(copy.boundary);
    beginPrivateConversation(legacy,load);
    expect(legacy).toHaveBeenCalledOnce(); expect(load).not.toHaveBeenCalled();
  });
  it("only opens the secure document on demand, with an explicit localized boundary and no recipient in the URL or automatic invite", () => {
    fixture.homeserver="https://matrix.test"; fixture.managed=true;
    const copy=secureInboxCopy("pl"), legacy=vi.fn(), load=vi.fn();
    render(<SecureInboxEntry language="pl" />);
    const link=screen.getByRole("link",{name:copy.title});
    expect(link).toHaveAttribute("href","/secure-messages");
    expect(link).toHaveAccessibleDescription(copy.boundary);
    expect(load).not.toHaveBeenCalled(); expect(legacy).not.toHaveBeenCalled();
    beginPrivateConversation(legacy,load);
    expect(load).toHaveBeenCalledExactlyOnceWith("/secure-messages"); expect(legacy).not.toHaveBeenCalled();
  });
  it("creates the canonical conversation metadata in cutover mode, rather than sourcing an unmapped Matrix room",()=>{
    fixture.managed=true;fixture.cutover=true;fixture.homeserver="https://matrix.test";
    const canonical=vi.fn(),load=vi.fn();
    beginPrivateConversation(canonical,load);
    expect(canonical).toHaveBeenCalledOnce();expect(load).not.toHaveBeenCalled();
  });
  it("never retries through the ordinary private-message mutation if navigation fails", () => {
    fixture.homeserver="https://matrix.test"; fixture.managed=true;
    const legacy=vi.fn();
    expect(()=>beginPrivateConversation(legacy,()=>{throw new Error("load blocked");})).toThrow("load blocked");
    expect(legacy).not.toHaveBeenCalled();
  });
});
