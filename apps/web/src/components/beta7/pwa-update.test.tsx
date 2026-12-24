import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PwaUpdatePrompt } from "./pwa-update";

vi.mock("@/lib/i18n", () => ({ useI18n: () => ({ t: (key:string)=>key }) }));

describe("PWA update prompt deferral during protected flows", () => {
  const descriptor = Object.getOwnPropertyDescriptor(navigator,"serviceWorker");
  afterEach(()=>{
    cleanup();
    if (descriptor) Object.defineProperty(navigator,"serviceWorker",descriptor);
    else Reflect.deleteProperty(navigator,"serviceWorker");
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
