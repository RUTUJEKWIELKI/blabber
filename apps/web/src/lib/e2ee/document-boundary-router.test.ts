import {createRootRoute, createRoute, createRouter, createMemoryHistory} from "@tanstack/react-router";
import {describe,expect,it,vi} from "vitest";
import {waitFor} from "@testing-library/react";
import {enforceSecureDocumentBoundary} from "./document-boundary";

/** Actual router's redirect/preload behavior, not a simulated callback. The
 * hard-navigation API itself is intercepted because JSDOM cannot reload. */
async function fixture(initial: string) {
  const before=vi.fn(({location,cause}: Parameters<typeof enforceSecureDocumentBoundary>[0])=>enforceSecureDocumentBoundary({location,cause},initial));
  const root=createRootRoute({beforeLoad:before});
  const ordinary=createRoute({getParentRoute:()=>root,path:"/home"});
  const secure=createRoute({getParentRoute:()=>root,path:"/secure-messages"});
  const keys=createRoute({getParentRoute:()=>root,path:"/settings/encryption"});
  const router=createRouter({routeTree:root.addChildren([ordinary,secure,keys]),history:createMemoryHistory({initialEntries:[initial]}),defaultPreload:"intent"});
  const navigate=router.navigate.bind(router);
  const reload=vi.fn();
  vi.spyOn(router,"navigate").mockImplementation(options=>{
    if(options.reloadDocument){reload(options.href);return new Promise<void>(()=>{});}
    return navigate(options);
  });
  await router.load();
  return {router,reload,before};
}
describe("actual router hard-document transition",()=>{
  it("does not navigate on hover/preload, but reloads on later secure entry",async()=>{
    const {router,reload,before}=await fixture("/home");
    await router.preloadRoute({to:"/secure-messages"});
    expect(before.mock.calls.some(([ctx])=>ctx.cause==="preload")).toBe(true);
    expect(reload).not.toHaveBeenCalled();
    void router.navigate({to:"/secure-messages"});
    await waitFor(()=>expect(reload).toHaveBeenCalledExactlyOnceWith("/secure-messages"));
  });
  it("does not enter key settings on preload and hard-navigates even from a secured thread",async()=>{
    const {router,reload}=await fixture("/secure-messages");
    await router.preloadRoute({to:"/settings/encryption"});expect(reload).not.toHaveBeenCalled();
    void router.navigate({to:"/settings/encryption"});
    await waitFor(()=>expect(reload).toHaveBeenCalledExactlyOnceWith("/settings/encryption"));
  });
  it("reloads before returning to an ordinary route, even after intent preload",async()=>{
    const {router,reload}=await fixture("/secure-messages");
    await router.preloadRoute({to:"/home"});expect(reload).not.toHaveBeenCalled();
    void router.navigate({to:"/home"});await waitFor(()=>expect(reload).toHaveBeenCalledExactlyOnceWith("/home"));
  });
});
