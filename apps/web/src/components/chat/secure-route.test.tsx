import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n";
import { secureInboxCopy } from "@/lib/i18n/secure-inbox";
import { SecureInboxGate } from "./secure-inbox-gate";

const ctx = vi.hoisted(() => ({ owner: "first", mapped: undefined as string|null|undefined, cutover:true, home: "https://matrix.example.test" as string | null, probe: vi.fn<()=>Promise<boolean>>() }));
vi.mock("@/lib/e2ee/pilot-config", () => ({
  get conversationCutoverBuild(){return ctx.cutover;}, managedSecurePilot: true, SECURE_INBOX_PATH: "/secure-messages", pilotHomeserver: () => ctx.home, pilotRuntimeAvailable: ctx.probe,
}));
vi.mock("./secure-inbox", () => ({ SecureInbox: ({incommonUserId}: {incommonUserId: string}) => <section>{incommonUserId}</section> }));
const copy=secureInboxCopy("en");
let worker: EventTarget;
let original: PropertyDescriptor | undefined;
beforeEach(() => {
  localStorage.setItem("incommon:language","en");
  original=Object.getOwnPropertyDescriptor(navigator,"serviceWorker");
  worker=new EventTarget();
  Object.defineProperty(navigator,"serviceWorker",{value:worker,configurable:true});
  ctx.owner="first";ctx.mapped=undefined;ctx.cutover=true; ctx.home="https://matrix.example.test"; ctx.probe.mockReset();
});
afterEach(() => {
  if(original)Object.defineProperty(navigator,"serviceWorker",original);
  else Reflect.deleteProperty(navigator,"serviceWorker");
  localStorage.clear();
});
const page=()=><I18nProvider><SecureInboxGate ownerId={ctx.owner} homeserver={ctx.home} mappedConversationId={ctx.mapped}/></I18nProvider>;
it("does not instantiate the secure inbox when the deployment is disabled", () => {
  ctx.home=null;
  render(page());
  expect(screen.getByText(copy.boundary)).toBeVisible();
  expect(ctx.probe).not.toHaveBeenCalled();
  expect(screen.queryByText(ctx.owner)).not.toBeInTheDocument();
});
it("requires a fresh runtime check on account switch and rejects a new service worker mid-check", async () => {
  let finish!:(ok:boolean)=>void;
  ctx.probe.mockResolvedValueOnce(true).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  const view=render(page()); await screen.findByText("first");
  ctx.owner="second"; view.rerender(page());
  expect(screen.queryByText("first")).not.toBeInTheDocument();
  expect(screen.queryByText("second")).not.toBeInTheDocument();
  await waitFor(()=>expect(ctx.probe).toHaveBeenCalledTimes(2));
  act(()=>{worker.dispatchEvent(new Event("controllerchange"));});
  await act(async()=>finish(true));
  expect(screen.getByRole("alert")).toHaveTextContent(copy.runtimeBlocked);
  expect(screen.getByRole("alert")).toHaveTextContent(copy.boundary);
  expect(screen.getByRole("link",{name:copy.retry})).toHaveAttribute("href","/secure-messages");
  expect(screen.queryByText("second")).not.toBeInTheDocument();
});
it("removes the active inbox on controller change without navigating into legacy chat", async () => {
  ctx.probe.mockResolvedValue(true);render(page());await screen.findByText("first");
  act(()=>{worker.dispatchEvent(new Event("controllerchange"));});
  expect(screen.queryByText("first")).not.toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent(copy.runtimeBlocked);
});

it("does not fall back to the standalone inbox on disabled or malformed mapped routes",async()=>{
  ctx.cutover=false;ctx.mapped="canonical";const view=render(page());
  expect(ctx.probe).not.toHaveBeenCalled();
  expect(screen.queryByText(ctx.owner)).not.toBeInTheDocument();
  ctx.cutover=true;ctx.mapped=null;view.rerender(page());
  expect(ctx.probe).not.toHaveBeenCalled();
  expect(screen.queryByText(ctx.owner)).not.toBeInTheDocument();
});
it("the document retry retains the canonical target",async()=>{
  ctx.mapped="canonical";ctx.probe.mockResolvedValue(false);render(page());
  expect(await screen.findByRole("link",{name:copy.retry})).toHaveAttribute("href","/secure-messages?conversation=canonical");
});
