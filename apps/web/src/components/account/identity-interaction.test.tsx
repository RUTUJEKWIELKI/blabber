import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { consentDestination, signedRequest } from "@/lib/identity-interaction";
import { Interaction } from "./identity-interaction";

vi.mock("@/components/public-preferences", () => ({ PublicPreferences: () => null }));
vi.mock("@/components/sign-in-form", () => ({ default: ({ identityFlow }: { identityFlow: boolean }) => <button>{identityFlow ? "Test sign in" : "Standard sign in"}</button> }));
vi.mock("./oauth-buttons", () => ({ OAuthButtons: () => null, ForgotPasswordLink: () => null }));
vi.mock("./passkey-section", () => ({ PasskeySignInButton: () => null }));

const query = "ba_param=client_id&client_id=fixture&sig=sig";
const summary = { name: "Test Reader", clientId: "fixture", redirectUri: "https://rp.example/callback", scopes: ["openid","profile"] };
const verified = { ...summary, account: { id: "fixture-user", name: "Ada" }, consentTicket: "session-bound-ticket" };
const api = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
beforeEach(() => {
  localStorage.clear(); localStorage.setItem("incommon:language", "en");
  vi.stubGlobal("fetch", api); api.mockReset();
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("sign-in interactions", () => {
  it("preserves repeated signed keys and excludes unsigned decorations", () => {
    expect(signedRequest("?ba_param=client_id&client_id=fixture&name=ignored&ba_param=scope&scope=openid&sig=value"))
      .toBe("ba_param=client_id&client_id=fixture&ba_param=scope&scope=openid&sig=value");
    expect(signedRequest("?client_id=fixture")).toBeNull();
    expect(signedRequest("?ba_param=a&sig=one&sig=two")).toBeNull();
  });
  it("never enables login for unsigned or server-rejected requests", async () => {
    const { rerender } = render(<Interaction step="login" query={null} />);
    expect(screen.getByRole("alert")).toBeVisible();
    expect(api).not.toHaveBeenCalled();
    api.mockResolvedValueOnce(Response.json({}, {status:400}));
    rerender(<Interaction step="login" query={query} />);
    await screen.findByRole("alert");
    expect(screen.queryByRole("button", {name:"Test sign in"})).not.toBeInTheDocument();
  });
  it("only exposes login after the app and redirect have been confirmed", async () => {
    api.mockResolvedValueOnce(Response.json(summary));
    render(<Interaction step="login" query={query} />);
    expect(await screen.findByText("Test Reader")).toBeVisible();
    expect(screen.getByText("rp.example")).toBeVisible();
    expect(screen.getByRole("button", {name:"Test sign in"})).toBeVisible();
    expect(api).toHaveBeenCalledWith(expect.stringMatching(/\/api\/identity\/request$/), expect.objectContaining({
      credentials:"include", referrerPolicy:"no-referrer", redirect:"error", cache:"no-store", body:JSON.stringify({oauth_query:query}),
    }));
  });
  it.each([true,false])("sends a single session-bound explicit decision (accept=%s) and follows only the verified callback", async (accept) => {
    const destination = summary.redirectUri + (accept ? "?code=new&state=r" : "?error=access_denied&state=r");
    api.mockResolvedValueOnce(Response.json(verified)).mockResolvedValueOnce(Response.json({ redirect:true, url:destination }));
    const navigate = vi.fn();
    render(<Interaction step="consent" query={query} navigate={navigate} />);
    expect(await screen.findByText("Ada")).toBeVisible();
    expect(screen.getByText("Your profile name and picture, if set")).toBeVisible();
    expect(api).toHaveBeenCalledTimes(1);
    const button=screen.getByRole("button",{name:accept?"Accept":"Decline"});
    fireEvent.click(button); fireEvent.click(button);
    await waitFor(() => expect(navigate).toHaveBeenCalledExactlyOnceWith(destination));
    expect(api).toHaveBeenCalledTimes(2);
    expect(api).toHaveBeenLastCalledWith(expect.stringMatching(/\/api\/auth\/oauth2\/consent$/), expect.objectContaining({
      headers:expect.objectContaining({"X-Identity-Consent":verified.consentTicket}),
      body:JSON.stringify({accept,oauth_query:query}), credentials:"include", referrerPolicy:"no-referrer",
    }));
  });
  it.each([{...verified,scopes:["openid","email"]},{...verified,consentTicket:undefined},{...verified,redirectUri:"data:text/plain,no"}])("fails closed for malformed consent data", async (invalid) => {
    api.mockResolvedValueOnce(Response.json(invalid));
    render(<Interaction step="consent" query={query}/>);
    await screen.findByRole("alert");
    expect(screen.queryByRole("button",{name:"Accept"})).not.toBeInTheDocument();
  });
  it("does not imply that profile is shared for openid only; a changed account cannot silently proceed",async()=>{
    api.mockResolvedValueOnce(Response.json({...verified,scopes:["openid"]})).mockResolvedValueOnce(Response.json({}, {status:403}));
    const navigate=vi.fn();
    render(<Interaction step="consent" query={query} navigate={navigate}/>);
    await screen.findByText("Ada");
    expect(screen.queryByText("Your profile name and picture, if set")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"Accept"}));
    await screen.findByRole("alert");expect(navigate).not.toHaveBeenCalled();expect(api).toHaveBeenCalledTimes(2);
  });
  it("starts a fresh review after an expired decision without automatically sending a second approval", async () => {
    api.mockResolvedValueOnce(Response.json(verified)).mockResolvedValueOnce(Response.json({}, {status:403}));
    const navigate = vi.fn();
    const previous = render(<Interaction step="consent" query={query} navigate={navigate} />);
    fireEvent.click(await screen.findByRole("button",{name:"Accept"}));
    await screen.findByRole("alert");
    expect(api).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("button",{name:"Accept"})).not.toBeInTheDocument();
    previous.unmount();
    const fresh = {...verified,consentTicket:"fresh-review-capability"};
    api.mockResolvedValueOnce(Response.json(fresh));
    render(<Interaction step="consent" query={query} navigate={navigate} />);
    const button = await screen.findByRole("button",{name:"Accept"});
    expect(api).toHaveBeenCalledTimes(3);
    expect(navigate).not.toHaveBeenCalled();
    const url = summary.redirectUri + "?code=new&state=r";
    api.mockResolvedValueOnce(Response.json({redirect:true,url}));
    fireEvent.click(button);
    await waitFor(() => expect(navigate).toHaveBeenCalledExactlyOnceWith(url));
    expect(api).toHaveBeenLastCalledWith(expect.stringMatching(/consent$/), expect.objectContaining({
      headers:expect.objectContaining({"X-Identity-Consent":fresh.consentTicket}),
    }));
  });
  it("does not follow a different origin, path, scheme, fragment or unmarked result",()=>{
    for(const url of ["https://other.example/callback","https://rp.example/other","https://rp.example/callback#fragment","https://user@rp.example/callback","javascript:alert(0)"]) {
      expect(consentDestination({redirect:true,url},summary.redirectUri)).toBeNull();
    }
    expect(consentDestination({url:summary.redirectUri},summary.redirectUri)).toBeNull();
  });
});
