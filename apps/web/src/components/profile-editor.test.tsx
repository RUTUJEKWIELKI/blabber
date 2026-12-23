import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ProfileExtrasSection } from "./settings-sections";

const mocks = vi.hoisted(() => ({ upload: vi.fn(), updateUser: vi.fn() }));
vi.mock("@/lib/auth-client", () => ({
  authClient: { updateUser: mocks.updateUser },
  getSessionCached: vi.fn(),
}));
vi.mock("@/lib/upload", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/upload")>(),
  uploadImage: mocks.upload,
}));

const user = { id: "owner", name: "Alex Rivera" };
const profile = {
  ...user, username: "alex", email: "private@example.test", isPrivate: false,
  bannerStyle: "dots", bannerUrl: "https://example.test/cover.png",
  birthdayMonth: 7, birthdayDay: 6, showBirthday: false, statusText: "Reading",
  profileLinks: [{ label: "Gallery", url: "https://example.test/gallery" }],
};
const meta = { layout: "classic", featuredMedia: [], interestsSection: true, guestbookEnabled: true };

async function renderEditor(pendingDomain?: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const mutations: Record<string, unknown> = {};
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const names = new URL(url).pathname.replace("/trpc/", "").split(",");
    const queries: Record<string, unknown> = {
      "user.profile": profile,
      "social.profileMeta": { ...meta, pendingDomain, domainToken: pendingDomain ? "fixture" : null },
      "social.friendsOverview": { birthdayReminders: true },
    };
    return Response.json(names.map((name, i) => {
      if (init.method === "POST") mutations[name] = JSON.parse(String(init.body))[i];
      return { result: { data: queries[name] ?? null } };
    }));
  });
  render(<QueryClientProvider client={client}><ProfileExtrasSection user={user} /></QueryClientProvider>);
  await screen.findByDisplayValue(profile.statusText);
  return mutations;
}

beforeEach(() => {
  localStorage.setItem("incommon:language", "en");
  mocks.upload.mockReset();
  mocks.updateUser.mockReset();
});
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.removeItem("incommon:language");
});

describe("profile editor", () => {
  it("keeps a pending verification bound to its original domain while editing a new one", async () => {
    const actor = userEvent.setup();
    const mutations = await renderEditor("example.test");
    const field = screen.getByRole("textbox", { name: "Your domain" });
    await actor.clear(field);
    await actor.type(field, "different.test");
    expect(screen.getByRole("heading", { name: "example.test" })).toBeVisible();
    expect(screen.getByText("incommon-verify=fixture")).toHaveAttribute("dir", "ltr");
    expect(mutations).toEqual({});
  });

  it("keeps the preview passive, updates visibility and saves only the current links and privacy fields", async () => {
    const actor = userEvent.setup();
    const mutations = await renderEditor();
    const preview = within(screen.getByRole("figure", { name: "Live preview" }));
    expect(preview.getByText("Gallery")).toBeVisible();
    expect(preview.queryByRole("link")).not.toBeInTheDocument();
    expect(preview.queryByText(profile.email)).not.toBeInTheDocument();
    expect(preview.queryByText(/Birthday:/)).not.toBeInTheDocument();
    const privacy = screen.getByRole("switch", { name: "Private account (follow requests)" });
    privacy.focus();
    await actor.keyboard(" ");
    expect(privacy).toBeChecked();
    expect(preview.getByText("Private account")).toBeVisible();
    await actor.click(screen.getByRole("switch", { name: "Show birthday" }));
    expect(preview.getByText(/Birthday:/)).toBeVisible();
    await actor.click(screen.getByRole("button", { name: "Remove banner image" }));
    await actor.click(screen.getByRole("button", { name: "Banner 2" }));
    await actor.click(screen.getByRole("button", { name: "Add link" }));
    await actor.type(screen.getByLabelText("Link 2 label"), "Blog");
    await actor.type(screen.getByLabelText("Link 2 URL"), "https://example.test/blog");
    await actor.click(screen.getByRole("button", { name: "Delete: Link 1 label" }));
    expect(preview.queryByText("Gallery")).not.toBeInTheDocument();
    expect(preview.getByText("Blog")).toBeVisible();
    expect(mutations).toEqual({});
    await actor.click(screen.getByRole("button", { name: "Save profile images and extras" }));
    await waitFor(() => expect(mutations["user.updateProfile"]).toEqual({
      bannerStyle: "clay", bannerUrl: null, statusText: "Reading",
      birthdayDay: 6, birthdayMonth: 7, showBirthday: true, isPrivate: true,
      profileLinks: [{ label: "Blog", url: "https://example.test/blog" }],
    }));
    expect(mocks.updateUser).not.toHaveBeenCalled();
  });

  it("locks uploads and the extras save button while the photo uploads, then saves it through auth", async () => {
    const actor = userEvent.setup();
    const upload = Promise.withResolvers<string>();
    mocks.upload.mockReturnValueOnce(upload.promise);
    await renderEditor();
    const file = new File(["example"], "portrait.png", { type: "image/png" });
    await actor.upload(screen.getByLabelText("Change profile photo"), file);
    expect(mocks.upload).not.toHaveBeenCalled();
    await actor.click(screen.getByRole("button", { name: "Use original" }));
    expect(mocks.upload).toHaveBeenCalledWith(file, "avatar");
    expect(screen.getByLabelText("Upload banner image")).toBeDisabled();
    const save = screen.getByRole("button", { name: "Save profile images and extras" });
    expect(save).toBeDisabled();
    upload.resolve("https://example.test/photo.png");
    await waitFor(() => expect(save).toBeEnabled());
    await actor.click(save);
    await waitFor(() => expect(mocks.updateUser).toHaveBeenCalledWith({ image: "https://example.test/photo.png" }));
  });
});
