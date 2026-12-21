import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ExternalLinks } from "@/components/external-link";
import { communityGamesCopy } from "@/lib/i18n/community-games";
import { FULL_LANGUAGES } from "@/lib/preferences";
import { CommunityGameLaunch, MemberGameLaunch } from "./community-game-launch";
import { CommunityGames } from "./community-games";

const api = vi.hoisted(() => ({list: vi.fn(), mine: vi.fn(), submit: vi.fn(), withdraw: vi.fn(), prepareLaunch: vi.fn()}));
vi.mock("@/utils/trpc", () => ({
  trpcClient: { communityGames: { list: {query: api.list}, mine: {query: api.mine}, submit: {mutate: api.submit}, withdraw: {mutate: api.withdraw}, prepareLaunch: {mutate: api.prepareLaunch} } },
}));
vi.mock("@/lib/i18n", () => ({useI18n: () => ({language: "en", t: (key: string) => (({"common.cancel": "Cancel", "common.tryAgain": "Try again", "common.loading": "Loading"} as Record<string,string>)[key] ?? key)})}));
vi.mock("@/lib/server-url", () => ({getServerOrigin: () => "https://api.incommon.rocks"}));
vi.mock("@/env", () => ({ ENV: { VITE_NEON_AUTH_URL: "https://identity.incommon.rocks" } }));

const game = {id: "game1", title: "Star Pond", description: "Catch the falling stars.", host: "starpond.itch.io"};
const gameUrl = "https://starpond.itch.io/stars";
const destination = {url: gameUrl, host: game.host};
const page = (items: unknown[], nextCursor: string | null = null) => ({items, nextCursor});
function setup(owner = "one") {
  const client = new QueryClient({ defaultOptions: { queries: {retry: false}, mutations: {retry: false} } });
  const app = (ownerId: string) => <QueryClientProvider client={client}><CommunityGames ownerId={ownerId} /><ExternalLinks /></QueryClientProvider>;
  const view = render(app(owner));
  return { user: userEvent.setup(), switchOwner: (id: string) => view.rerender(app(id)) };
}

beforeEach(() => {
  vi.resetAllMocks();
  api.list.mockResolvedValue(page([game]));
  api.mine.mockResolvedValue(page([]));
  api.submit.mockResolvedValue({id: game.id, status: "pending"});
  api.withdraw.mockResolvedValue({id: game.id, status: "withdrawn"});
  api.prepareLaunch.mockResolvedValue(destination);
});

afterEach(() => vi.useRealTimers());

describe("community game directory", () => {
  it("only requests the approved directory on entry and offers a referrer-free link after explicit confirmation", async () => {
    // Ignore raw URLs even if a stale client cache or mixed-version rollout provides one.
    const staleUrl = "https://starpond.itch.io/old-path";
    api.list.mockResolvedValueOnce(page([{...game, url: staleUrl}]));
    const {user} = setup();
    const launch = await screen.findByRole("button", {name: "Open game: Star Pond"});
    expect(api.list).toHaveBeenCalledTimes(1); expect(api.mine).not.toHaveBeenCalled();
    expect(screen.getByText(game.host)).toBeVisible();
    expect(document.querySelector("a[href],iframe,img,object,embed")).toBeNull();
    await user.click(launch);
    const dialog = screen.getByRole("dialog", {name: "You’re leaving incommon"});
    expect(within(dialog).getByRole("button", {name: "Cancel"})).toHaveFocus();
    expect(api.prepareLaunch).not.toHaveBeenCalled();
    expect(within(dialog).queryByRole("link")).toBeNull();
    expect(dialog).not.toHaveTextContent(staleUrl);
    await user.click(within(dialog).getByRole("button", {name: "Check availability"}));
    expect(api.prepareLaunch).toHaveBeenCalledWith({id: game.id}, {signal: expect.any(AbortSignal)});
    const link = await within(dialog).findByRole("link", {name: "Open in a new tab"});
    expect(link).toHaveAttribute("href", gameUrl);
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link).toHaveAttribute("referrerpolicy", "no-referrer");
    expect(link).toHaveAttribute("target", "_blank");
    // The global capture listener must not offer to proxy a game into the in-app reader.
    let nativeNavigation = false;
    link.addEventListener("click", event => { nativeNavigation = !event.defaultPrevented; event.preventDefault(); }, {once: true});
    await user.click(link); expect(nativeNavigation).toBe(true);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("link")).toBeNull(); expect(launch).toHaveFocus();
  });

  it("fails closed when a previously listed game is withdrawn before the visitor checks it", async () => {
    const {user} = setup();
    await user.click(await screen.findByRole("button", {name:"Open game: Star Pond"}));
    expect(api.prepareLaunch).not.toHaveBeenCalled();
    api.prepareLaunch.mockRejectedValueOnce({data: {code: "NOT_FOUND"}});
    await user.click(screen.getByRole("button", {name:"Check availability"}));
    expect(await screen.findByRole("alert")).toHaveTextContent(communityGamesCopy("en").blocked);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("fails closed on a different host even when the new destination is otherwise eligible", async () => {
    const user = userEvent.setup();
    api.prepareLaunch.mockResolvedValueOnce({url: "https://other.itch.io/stars", host: "other.itch.io"});
    render(<MemberGameLaunch id={game.id} title={game.title} host={game.host} />);
    await user.click(screen.getByRole("button", {name:"Open game: Star Pond"}));
    await user.click(screen.getByRole("button", {name:"Check availability"}));
    expect(await screen.findByRole("alert")).toHaveTextContent(communityGamesCopy("en").blocked);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("aborts pending checks on Cancel and ignores their result after reopening", async () => {
    const user = userEvent.setup();
    let finish!: (value: typeof destination) => void;
    api.prepareLaunch.mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
    render(<MemberGameLaunch id={game.id} title={game.title} host={game.host} />);
    const open = screen.getByRole("button", {name:"Open game: Star Pond"});
    await user.click(open);
    await user.click(screen.getByRole("button", {name:"Check availability"}));
    const signal = api.prepareLaunch.mock.calls[0]?.[1].signal as AbortSignal;
    await user.click(screen.getByRole("button", {name:"Cancel"}));
    expect(signal.aborted).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(open);
    await act(async () => finish(destination));
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByRole("button", {name:"Check availability"})).toBeVisible();
  });

  it("can retry a network failure without navigating", async () => {
    const user = userEvent.setup();
    api.prepareLaunch.mockRejectedValueOnce(new Error("network down"));
    render(<MemberGameLaunch id={game.id} title={game.title} host={game.host} />);
    await user.click(screen.getByRole("button", {name:"Open game: Star Pond"}));
    await user.click(screen.getByRole("button", {name:"Check availability"}));
    expect(await screen.findByRole("alert")).toHaveTextContent(communityGamesCopy("en").failed);
    expect(screen.queryByRole("link")).toBeNull();
    await user.click(screen.getByRole("button", {name:"Try again"}));
    expect(await screen.findByRole("link", {name:"Open in a new tab"})).toBeVisible();
    expect(api.prepareLaunch).toHaveBeenCalledTimes(2);
  });

  it("discards a verified URL after its freshness window and requires a new check", async () => {
    const user = userEvent.setup();
    render(<MemberGameLaunch id={game.id} title={game.title} host={game.host} />);
    await user.click(screen.getByRole("button", {name:"Open game: Star Pond"}));
    vi.useFakeTimers({toFake:["Date"]});
    await user.click(screen.getByRole("button", {name:"Check availability"}));
    const link = await screen.findByRole("link", {name:"Open in a new tab"});
    expect(link).toHaveAttribute("href", gameUrl);
    expect(link).toHaveFocus();
    vi.setSystemTime(Date.now() + 16_000);
    // Browser may not have run the timeout yet; the native link still must not open.
    const click = new MouseEvent("click", {bubbles:true, cancelable:true});
    act(() => { link.dispatchEvent(click); });
    expect(click.defaultPrevented).toBe(true);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(communityGamesCopy("en").checkExpired);
    expect(screen.getByRole("button", {name:"Try again"})).toHaveFocus();
    api.prepareLaunch.mockRejectedValueOnce({data:{code:"NOT_FOUND"}});
    await user.click(screen.getByRole("button", {name:"Try again"}));
    expect(await screen.findByRole("alert")).toHaveTextContent(communityGamesCopy("en").blocked);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it.each([
    {host: "other.itch.io", url: gameUrl},
    {host: game.host, url: gameUrl + "?theme=night"},
    {host: "www.incommon.rocks", url: "https://www.incommon.rocks/play"},
  ])("has no launch action for inconsistent or ineligible destinations", ({host, url}) => {
    render(<CommunityGameLaunch title={game.title} host={host} url={url} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("shows a real empty state and retries a failed request without fake listings", async () => {
    api.list.mockRejectedValueOnce(new Error()).mockResolvedValue(page([]));
    const {user} = setup();
    expect(await screen.findByRole("alert")).toBeVisible();
    await user.click(screen.getByRole("button", {name: "Try again"}));
    expect(await screen.findByText(communityGamesCopy("en").empty)).toBeVisible();
    expect(screen.queryByRole("button", {name: /Open game:/})).toBeNull();
  });

  it("loads the next catalog page without automatically reaching a game host", async () => {
    api.list.mockResolvedValueOnce(page([game], "two")).mockResolvedValueOnce(page([{...game, id:"game2", title:"Moon Pond"}]));
    const {user} = setup();
    await user.click(await screen.findByRole("button", {name: "Load more"}));
    expect(await screen.findByText("Moon Pond")).toBeVisible();
    expect(api.list).toHaveBeenLastCalledWith({cursor:"two"}, expect.anything());
    expect(document.querySelector("a[href],iframe,img")).toBeNull();
  });

  it("sends a trimmed title, description and approved URL shape for moderator review, without publishing optimistically", async () => {
    api.list.mockResolvedValue(page([])); api.mine.mockResolvedValue(page([{...game, status: "pending"}]));
    const {user} = setup();
    await user.click(screen.getByRole("button", {name: "Submit a game"}));
    await user.type(screen.getByLabelText("Game title"), " Star Pond ");
    await user.type(screen.getByLabelText("How do you play?"), " Catch the falling stars. ");
    await user.type(screen.getByLabelText("Public game URL"), gameUrl);
    await user.click(screen.getByRole("button", {name: "Send for review"}));
    expect(await screen.findByText("Awaiting review")).toBeVisible();
    expect(api.submit).toHaveBeenCalledWith({title:game.title, description:game.description, url:gameUrl});
    await user.click(screen.getByRole("button", {name: "Discover games"}));
    expect(await screen.findByText(communityGamesCopy("en").empty)).toBeVisible();
  });

  it("does not submit a query-bearing URL; rate-limited valid submissions keep form values", async () => {
    api.submit.mockRejectedValue({data:{code:"TOO_MANY_REQUESTS"}});
    const {user} = setup();
    await user.click(screen.getByRole("button", {name:"Submit a game"}));
    await user.type(screen.getByLabelText("Game title"), game.title);
    await user.type(screen.getByLabelText("How do you play?"), game.description);
    const field = screen.getByLabelText("Public game URL");
    await user.type(field, gameUrl + "?v=1");
    await user.click(screen.getByRole("button", {name:"Send for review"}));
    expect(api.submit).not.toHaveBeenCalled(); expect(screen.getByRole("alert")).toHaveTextContent(communityGamesCopy("en").invalid);
    await user.clear(field); await user.type(field, gameUrl);
    await user.click(screen.getByRole("button", {name:"Send for review"}));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(communityGamesCopy("en").limit));
    expect(field).toHaveValue(gameUrl);
  });

  it("never displays a previous user's private submissions after an account switch", async () => {
    api.mine.mockResolvedValueOnce(page([{...game, title:"Private pending game", status:"pending"}])).mockResolvedValue(page([]));
    const {user, switchOwner} = setup();
    await user.click(screen.getByRole("button", {name:"My submissions"}));
    expect(await screen.findByText("Private pending game")).toBeVisible();
    switchOwner("two");
    await user.click(screen.getByRole("button", {name:"My submissions"}));
    expect(screen.queryByText("Private pending game")).toBeNull();
    expect(await screen.findByText(communityGamesCopy("en").mineEmpty)).toBeVisible();
  });

  it("asks twice before withdrawing and updates the listing only after the backend confirms", async () => {
    api.mine.mockResolvedValueOnce(page([{...game, status:"approved"}])).mockResolvedValue(page([{...game, status:"withdrawn"}]));
    const {user} = setup();
    await user.click(screen.getByRole("button", {name:"My submissions"}));
    await user.click(await screen.findByRole("button", {name:"Withdraw"}));
    await user.click(screen.getByRole("button", {name:"Cancel"})); expect(api.withdraw).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", {name:"Withdraw"})); await user.click(screen.getByRole("button", {name:"Withdraw"}));
    expect(await screen.findByText("Withdrawn")).toBeVisible();
    expect(api.withdraw).toHaveBeenCalledWith({id:game.id});
    expect(screen.queryByRole("button", {name:"Withdraw"})).toBeNull();
  });

  it("provides complete localized copy for all full locales and an explicit fallback", () => {
    const en = communityGamesCopy("en");
    for (const language of FULL_LANGUAGES) {
      expect(Object.keys(communityGamesCopy(language)).sort()).toEqual(Object.keys(en).sort());
      if (language !== "en") expect(communityGamesCopy(language).warning).not.toEqual(en.warning);
    }
    expect(communityGamesCopy("fi")).toEqual(en);
  });
});
