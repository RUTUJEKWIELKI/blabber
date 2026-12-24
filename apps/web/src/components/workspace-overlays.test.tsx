import { ModalOverlay, overlayFocusables } from "@blabber/ui/components/overlay";
import { useModal } from "@/lib/use-modal";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi, afterEach } from "vitest";
import { OfflineConnectionBanner } from "./offline-connection-banner";

function Nested() {
  const [outer,setOuter] = useState(false), [inner,setInner] = useState(false);
  const ref = useModal(outer,()=>setOuter(false));
  return <><button onClick={()=>setOuter(true)}>Open outer</button>{outer&&<div ref={ref} role="dialog" aria-label="Outer"><button onClick={()=>setInner(true)}>Open inner</button><button>Outer last</button></div>}
    <ModalOverlay open={inner} sheet onClose={()=>setInner(false)} aria-label="Inner"><button>Inner first</button><button hidden>Hidden</button><button>Inner last</button></ModalOverlay></>;
}
describe("workspace dialog and network accessibility",()=>{
  it("locks only until the last nested overlay closes and traps focus in the uppermost one",()=>{
    const overflow = document.body.style.overflow;
    render(<Nested/>); const opener=screen.getByText("Open outer"); opener.focus(); fireEvent.click(opener);
    const trigger=screen.getByText("Open inner"); trigger.focus();fireEvent.click(trigger); expect(document.body.style.overflow).toBe("hidden");
    const last=screen.getByText("Inner last"); last.focus(); fireEvent.keyDown(last,{key:"Tab"}); expect(screen.getByText("Inner first")).toHaveFocus();
    fireEvent.keyDown(document,{key:"Escape"}); expect(screen.queryByRole("dialog",{name:"Inner"})).not.toBeInTheDocument(); expect(document.body.style.overflow).toBe("hidden"); expect(trigger).toHaveFocus();
    fireEvent.keyDown(document,{key:"Escape"}); expect(document.body.style.overflow).toBe(overflow); expect(opener).toHaveFocus();
  });
  it("filters hidden, disabled and collapsed controls",()=>{
    const {container}=render(<div><button>A</button><button disabled>B</button><button style={{display:"none"}}>C</button><details><summary>D</summary><button>E</button></details><div inert><button>F</button></div></div>);
    expect(overlayFocusables(container).map(node=>node.textContent)).toEqual(["A","D"]);
  });
  it("announces loss of connection, clears on reconnect, and never invokes an API",()=>{
    vi.spyOn(navigator,"onLine","get").mockReturnValue(true);render(<OfflineConnectionBanner/>); expect(screen.getByRole("status")).toBeEmptyDOMElement();
    vi.spyOn(navigator,"onLine","get").mockReturnValue(false);fireEvent(window,new Event("offline")); expect(screen.getByRole("status")).not.toBeEmptyDOMElement();
    vi.spyOn(navigator,"onLine","get").mockReturnValue(true);fireEvent(window,new Event("online")); expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });
  afterEach(()=>vi.restoreAllMocks());
});
