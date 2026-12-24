import { render, screen, fireEvent, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { IdentityAppsSection } from "./identity-apps-section";

const app={clientId:"id_hello",name:"Reader",redirectUri:"https://reader.example/return"};
const grant={id:"g_1", clientId:"id_other",name:"Other site",scopes:["openid"]};
const api=vi.fn<(url:string, init:RequestInit)=>Promise<Response>>();
beforeEach(()=>{localStorage.clear(); localStorage.setItem("incommon:language","en");api.mockReset();vi.stubGlobal("fetch",api);});
afterEach(()=>{vi.unstubAllGlobals();});

it("shows a clear disabled state rather than a broken registration form",async()=>{
  api.mockResolvedValueOnce(new Response(null,{status:404}));
  render(<IdentityAppsSection ownerId="owner"/>);
  expect(await screen.findByText("App registration is not available on this server.")).toBeVisible();
  expect(screen.queryByRole("button",{name:"Register app"})).not.toBeInTheDocument();
  expect(screen.getByRole("link",{name:"Integration guide"})).toHaveAttribute("href","/docs/sign-in-with-incommon");
});

it("registers on the separate public-client endpoint and reloads the committed list without exposing a secret",async()=>{
  api.mockResolvedValueOnce(Response.json({apps:[]})).mockResolvedValueOnce(Response.json({grants:[]}))
    .mockResolvedValueOnce(Response.json(app,{status:201})).mockResolvedValueOnce(Response.json({apps:[app]}))
    .mockResolvedValueOnce(Response.json({grants:[]}));
  render(<IdentityAppsSection ownerId="owner"/>);
  fireEvent.change(await screen.findByLabelText("App name"),{target:{value:"  Reader  "}});
  fireEvent.change(screen.getByLabelText("Callback URL"),{target:{value:app.redirectUri}});
  fireEvent.click(screen.getByRole("button",{name:"Register app"}));
  expect(await screen.findByText(app.clientId)).toBeVisible();
  expect(api).toHaveBeenNthCalledWith(3,expect.stringMatching(/\/api\/identity\/apps$/),expect.objectContaining({
    method:"POST", credentials:"include", cache:"no-store", body:JSON.stringify({name:"Reader",redirectUri:app.redirectUri}),
  }));
  expect(screen.queryByText(/client secret/i)).not.toBeInTheDocument();
});

it("disconnects only the selected grant after explicit confirmation and clears the previous owner's view",async()=>{
  api.mockResolvedValueOnce(Response.json({apps:[app]})).mockResolvedValueOnce(Response.json({grants:[grant]}))
    .mockResolvedValueOnce(new Response(null,{status:204})).mockResolvedValueOnce(Response.json({apps:[app]}))
    .mockResolvedValueOnce(Response.json({grants:[]})).mockResolvedValueOnce(Response.json({apps:[]})).mockResolvedValueOnce(Response.json({grants:[]}));
  const {rerender}=render(<IdentityAppsSection ownerId="owner"/>);
  const row=within((await screen.findByText("Other site")).closest("li")!);
  fireEvent.click(row.getByRole("button",{name:"Disconnect"}));
  expect(api).toHaveBeenCalledTimes(2);
  fireEvent.click(row.getByRole("button",{name:"Disconnect"}));
  await screen.findByText("No connected apps.");
  expect(api).toHaveBeenNthCalledWith(3,expect.stringMatching(/\/api\/identity\/grants\/g_1$/),expect.objectContaining({method:"DELETE"}));
  rerender(<IdentityAppsSection ownerId="new-owner"/>);
  expect(screen.queryByText(app.name)).not.toBeInTheDocument();
  await screen.findByText("No sign-in apps registered yet.");
});
