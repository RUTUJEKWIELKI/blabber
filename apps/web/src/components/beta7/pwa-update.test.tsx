import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PwaUpdatePrompt } from "./pwa-update";

vi.mock("@/lib/i18n", () => ({ useI18n: () => ({ t: (key:string)=>key }) }));
const builds = vi.hoisted(() => ({native:false, matrix:false, productionDm:false}));
vi.mock("@/lib/e2ee/native-dm-config", () => ({get nativeDmBuild(){return builds.native;},get nativeProductionDmBuild(){return builds.productionDm;}}));
vi.mock("@/lib/e2ee/pilot-config", () => ({get securePilotBuild(){return builds.matrix;}}));

describe("PWA update prompt deferral during protected flows", () => {
  const descriptor = Object.getOwnPropertyDescriptor(navigator,"serviceWorker");
  afterEach(()=>{
    cleanup();
    builds.native = false;
    builds.matrix = false;
    builds.productionDm = false;
    localStorage.removeItem("incommon:native-browser-boundary:v1");
    if (descriptor) Object.defineProperty(navigator,"serviceWorker",descriptor);
    else Reflect.deleteProperty(navigator,"serviceWorker");
  });
  it.each(["native","matrix"] as const)("never tracks or activates an old worker in %s encryption build", async build => {
    builds[build] = true;
    const container = Object.assign(new EventTarget(),{controller:{}, getRegistration:vi.fn()});
    Object.defineProperty(navigator,"serviceWorker",{configurable:true,value:container});
    render(<PwaUpdatePrompt/>);
    await Promise.resolve();
    expect(container.getRegistration).not.toHaveBeenCalled();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
  it("tracks a waiting worker without obstructing onboarding and shows it again afterward", async () => {
    const waiting = Object.assign(new EventTarget(),{state:"installed",postMessage:vi.fn()});
    const registration = Object.assign(new EventTarget(),{waiting,installing:null,update:vi.fn(async()=>{})});
    const serviceWorker = Object.assign(new EventTarget(),{controller:{}, getRegistration:vi.fn(async()=>registration)});
    Object.defineProperty(navigator,"serviceWorker",{configurable:true,value:serviceWorker});
    const props={deferred:true};
    const view=render(<PwaUpdatePrompt {...props}/>);
    await waitFor(()=>expect(serviceWorker.getRegistration).toHaveBeenCalledOnce());
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    view.rerender(<PwaUpdatePrompt deferred={false}/>);
    expect(await screen.findByRole("status")).toBeVisible();
    view.rerender(<PwaUpdatePrompt deferred/>);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(waiting.postMessage).not.toHaveBeenCalled();
  });
});
