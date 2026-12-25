import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n";
import { RoomStage, type IceServer } from "./room-stage";

const sdk = vi.hoisted(() => ({ connect: vi.fn(), disconnect: vi.fn() }));
vi.mock("livekit-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("livekit-client")>();
  return {
    ...actual,
    Room: class {
      connect = sdk.connect;
      disconnect = sdk.disconnect;
      on = vi.fn();
      off = vi.fn();
    },
  };
});

afterEach(() => vi.resetAllMocks());

const stun: IceServer = { urls: ["stun:stun.example.test:3478"] };
const turn: IceServer = {
  urls: ["turns:relay.example.test:5349?transport=tcp"],
  username: "disposable-expiring-user",
  credential: "disposable-credential",
};

function mount(url: string, iceServers: IceServer[]) {
  // Capture the real mounted Room.connect arguments without opening a socket,
  // requesting media permissions or exposing a production credential.
  sdk.connect.mockImplementation(() => new Promise<void>(() => {}));
  sdk.disconnect.mockResolvedValue(undefined);
  return render(<I18nProvider><RoomStage url={url} token="fixture-token" role="listener"
    iceServers={iceServers} initialPrefs={{ microphoneId: null, cameraId: null, speakerId: null,
      noiseSuppression: true, echoCancellation: true, autoGainControl: true }}
    onSavePrefs={async () => {}} onLeave={() => {}} /></I18nProvider>);
}

describe("LiveKit stage ICE configuration", () => {
  it.each([
    ["wss://project.livekit.cloud", [stun]],
    ["wss://project.livekit.cloud", [stun, turn]],
    ["wss://sfu.example.test", [stun]],
    ["wss://sfu.example.test", [stun, { urls: turn.urls }]],
  ] as const)("keeps SFU-advertised ICE on %s without an explicit self-host relay", async (url, servers) => {
    const view = mount(url, [...servers]);
    await waitFor(() => expect(sdk.connect).toHaveBeenCalledOnce());
    expect(sdk.connect).toHaveBeenCalledWith(url, "fixture-token", undefined);
    view.unmount();
    expect(sdk.disconnect).toHaveBeenCalledOnce();
  });

  it("preserves the authenticated external TURN override for self-hosted SFUs", async () => {
    const url = "wss://sfu.example.test", servers = [stun, turn];
    const view = mount(url, servers);
    await waitFor(() => expect(sdk.connect).toHaveBeenCalledOnce());
    expect(sdk.connect).toHaveBeenCalledWith(url, "fixture-token", { rtcConfig: { iceServers: servers } });
    view.unmount();
    expect(sdk.disconnect).toHaveBeenCalledOnce();
  });
});
