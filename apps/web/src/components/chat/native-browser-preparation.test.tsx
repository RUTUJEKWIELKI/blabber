import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NativeBrowserPreparation } from "./native-browser-preparation";
import { SUPPORTED_LANGUAGES } from "@/lib/preferences";
import { nativeConnectionCopy } from "@/lib/i18n/native-connection";

const api = vi.hoisted(() => ({confirm:vi.fn(), allowed:vi.fn(), prepare:vi.fn(), subscribe:vi.fn()}));
vi.mock("@/lib/e2ee/native-production-browser",()=>({
  confirmNativeProductionBrowserDocument:api.confirm,nativeProductionBrowserDocumentAllowed:api.allowed,
  prepareNativeProductionBrowser:api.prepare,subscribeOrdinaryNativePwaAllowed:api.subscribe,
}));
vi.mock("@/lib/i18n",()=>({useI18n:()=>({language:"en",t:(key:string)=>key})}));

beforeEach(()=>{
  Object.values(api).forEach(f=>f.mockReset());api.allowed.mockReturnValue(true);
  api.subscribe.mockReturnValue(()=>{});vi.useFakeTimers();
});
afterEach(()=>{cleanup();vi.useRealTimers();});
const mount=(reload=vi.fn())=>render(<NativeBrowserPreparation reload={reload}><p>Secure editor</p></NativeBrowserPreparation>);

describe("production browser recovery",()=>{
  it("explains a slow worker check, times it out, ignores its late success, and retries only the read", async()=>{
    let finish!:(result:boolean)=>void;
    api.confirm.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve})).mockResolvedValueOnce(true);
    const reload=vi.fn(); mount(reload);
    await act(async()=>{vi.advanceTimersByTime(6000);});
    expect(screen.getByRole("status")).toHaveTextContent(nativeConnectionCopy("en","slow"));
    await act(async()=>{vi.advanceTimersByTime(9000);});
    expect(screen.getByRole("alert")).toHaveTextContent(nativeConnectionCopy("en","unavailable"));
    await act(async()=>finish(true));
    expect(screen.queryByText("Secure editor")).toBeNull();
    await act(async()=>fireEvent.click(screen.getByRole("button",{name:"common.tryAgain"})));
    expect(screen.getByText("Secure editor")).toBeVisible();expect(api.confirm).toHaveBeenCalledTimes(2);
    expect(api.prepare).not.toHaveBeenCalled();expect(reload).not.toHaveBeenCalled();
  });
  it("recovers from a rejected browser query without preparing or reloading the browser", async()=>{
    api.confirm.mockRejectedValueOnce(Error("private browser data")).mockResolvedValueOnce(false);
    const reload=vi.fn();mount(reload);await act(async()=>{});
    expect(screen.getByRole("alert")).toBeVisible();
    await act(async()=>fireEvent.click(screen.getByRole("button",{name:"common.tryAgain"})));
    expect(screen.getByRole("button",{name:"Prepare this browser and reload"})).toBeEnabled();
    expect(screen.queryByText("Secure editor")).toBeNull();expect(api.prepare).not.toHaveBeenCalled();expect(reload).not.toHaveBeenCalled();
  });
  it("gives a manually failed preparation a retry; focus never repeats that action",async()=>{
    api.confirm.mockResolvedValue(false);api.prepare.mockRejectedValueOnce(Error("storage is busy"));
    const reload=vi.fn();mount(reload);await act(async()=>{});
    await act(async()=>fireEvent.click(screen.getByRole("button",{name:"Prepare this browser and reload"})));
    expect(screen.getByRole("alert")).toBeVisible();
    await act(async()=>window.dispatchEvent(new Event("focus")));
    expect(api.prepare).toHaveBeenCalledTimes(1);expect(reload).not.toHaveBeenCalled();
  });
  it("does not replay a hung preparation or let a late success reload a page without warning",async()=>{
    let finish!:(result:boolean)=>void;
    api.confirm.mockResolvedValue(false);api.prepare.mockImplementation(()=>new Promise(resolve=>{finish=resolve}));
    const reload=vi.fn(); mount(reload);await act(async()=>{});
    await act(async()=>fireEvent.click(screen.getByRole("button",{name:"Prepare this browser and reload"})));
    await act(async()=>vi.advanceTimersByTime(20_000));
    expect(screen.getByRole("status")).toHaveTextContent(nativeConnectionCopy("en","checkPreparation"));
    expect(screen.queryByRole("button",{name:"Prepare this browser and reload"})).toBeNull();
    await act(async()=>finish(true));expect(reload).not.toHaveBeenCalled();expect(api.prepare).toHaveBeenCalledOnce();
    await act(async()=>fireEvent.click(screen.getByRole("button",{name:"Reload this page"})));
    expect(reload).toHaveBeenCalledOnce();expect(api.prepare).toHaveBeenCalledOnce();
  });
  it("ships nonfallback warning copy for every supported language",()=>{
    for(const state of ["offline","slow","unavailable","checkPreparation","reload"] as const){
      const messages=SUPPORTED_LANGUAGES.map(language=>nativeConnectionCopy(language,state));
      expect(messages).toHaveLength(26);expect(new Set(messages).size).toBe(26);
      expect(messages.every(message=>message.trim().length>0)).toBe(true);
    }
  });
});
