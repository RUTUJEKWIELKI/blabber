import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NativeWorkerRetirement } from "./native-worker-retirement";
import { nativeWorkerRetirementCopy } from "@/lib/i18n/native-worker-retirement";
import { SUPPORTED_LANGUAGES } from "@/lib/preferences";
const fixture = vi.hoisted(() => ({ can: vi.fn(), retire: vi.fn() }));
vi.mock("@/lib/e2ee/native-worker-retirement", () => ({
  canRetireNativeWorker: fixture.can, retireNativeWorker: fixture.retire,
}));
vi.mock("@/lib/i18n", () => ({useI18n: () => ({language:"en",t:(key:string)=>key})}));

beforeEach(() => {
  fixture.can.mockReset().mockResolvedValue(true);
  fixture.retire.mockReset().mockResolvedValue(true);
});
afterEach(cleanup);

describe("explicit worker retirement", () => {
  it("offers a localized choice, never automatically unregisters or reloads, and reloads once", async () => {
    const reload = vi.fn();
    render(<NativeWorkerRetirement reload={reload}/>);
    const button = await screen.findByRole("button",{name:"Remove offline worker and reload"});
    expect(screen.getByText(/does not delete device keys/i)).toBeInTheDocument();
    expect(fixture.retire).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    await userEvent.dblClick(button);
    expect(fixture.retire).toHaveBeenCalledOnce();
    expect(reload).toHaveBeenCalledOnce();
    expect(button).toBeDisabled();
  });
  it("does not reload on failure", async () => {
    const reload = vi.fn();
    fixture.retire.mockResolvedValue(false);
    render(<NativeWorkerRetirement reload={reload}/>);
    await userEvent.click(await screen.findByRole("button",{name:"Remove offline worker and reload"}));
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(reload).not.toHaveBeenCalled();
  });
  it("does not offer retirement when the helper finds an unsupported worker", async () => {
    fixture.can.mockResolvedValue(false);
    render(<NativeWorkerRetirement/>);
    await waitFor(()=>expect(fixture.can).toHaveBeenCalledOnce());
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(fixture.retire).not.toHaveBeenCalled();
  });
  it("has complete text for every supported language", () => {
    expect(SUPPORTED_LANGUAGES).toHaveLength(26);
    for(const language of SUPPORTED_LANGUAGES)
      expect(Object.values(nativeWorkerRetirementCopy(language)).every(value=>value.trim().length>0)).toBe(true);
  });
});
