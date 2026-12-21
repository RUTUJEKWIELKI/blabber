import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ExternalLinks } from "@/components/external-link";
import { communityGamesCopy } from "@/lib/i18n/community-games";
import { FULL_LANGUAGES } from "@/lib/preferences";
import { CommunityGameLaunch } from "./community-game-launch";
import { CommunityGames } from "./community-games";

const api = vi.hoisted(() => ({list: vi.fn(), mine: vi.fn(), submit: vi.fn(), withdraw: vi.fn()}));
vi.mock("@/utils/trpc", () => ({
  trpcClient: { communityGames: { list: {query: api.list}, mine: {query: api.mine}, submit: {mutate: api.submit}, withdraw: {mutate: api.withdraw} } },
}));
vi.mock("@/lib/i18n", () => ({useI18n: () => ({language: "en", t: (key: string) => (({"common.cancel": "Cancel", "common.tryAgain": "Try again", "common.loading": "Loading"} as Record<string,string>)[key] ?? key)})}));
vi.mock("@/lib/server-url", () => ({getServerOrigin: () => "https://api.incommon.rocks"}));
vi.mock("@/env", () => ({ ENV: { VITE_NEON_AUTH_URL: "https://identity.incommon.rocks" } }));

const game = {id: "game1", title: "Star Pond", description: "Catch the falling stars.", url: "https://starpond.itch.io/stars", host: "starpond.itch.io"};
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
});

describe("community game directory", () => {
  it("only requests the approved directory on entry and offers a referrer-free link after explicit confirmation", async () => {
    const {user} = setup();
    const launch = await screen.findByRole("button", {name: "Open game: Star Pond"});
    expect(api.list).toHaveBeenCalledTimes(1); expect(api.mine).not.toHaveBeenCalled();
    expect(screen.getByText(game.host)).toBeVisible();
    expect(document.querySelector("a[href],iframe,img,object,embed")).toBeNull();
    await user.click(launch);
    const dialog = screen.getByRole("dialog", {name: "You’re leaving incommon"});
    expect(within(dialog).getByRole("button", {name: "Cancel"})).toHaveFocus();
    const link = within(dialog).getByRole("link", {name: "Open in a new tab"});
    expect(link).toHaveAttribute("href", game.url);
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

  it.each([
    {host: "other.itch.io", url: game.url},
    {host: game.host, url: game.url + "?theme=night"},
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
    await user.type(screen.getByLabelText("Public game URL"), game.url);
    await user.click(screen.getByRole("button", {name: "Send for review"}));
    expect(await screen.findByText("Awaiting review")).toBeVisible();
    expect(api.submit).toHaveBeenCalledWith({title:game.title, description:game.description, url:game.url});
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
    await user.type(field, game.url + "?v=1");
    await user.click(screen.getByRole("button", {name:"Send for review"}));
    expect(api.submit).not.toHaveBeenCalled(); expect(screen.getByRole("alert")).toHaveTextContent(communityGamesCopy("en").invalid);
    await user.clear(field); await user.type(field, game.url);
    await user.click(screen.getByRole("button", {name:"Send for review"}));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(communityGamesCopy("en").limit));
    expect(field).toHaveValue(game.url);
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
