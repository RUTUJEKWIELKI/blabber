import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { I18nProvider } from "@/lib/i18n";
import { PostComposer } from "./post-composer";
import { ReplyImage } from "./reply-image";

const ok = (data: unknown) => Response.json([{ result: { data } }]);
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("incommon:language", "en");
  vi.stubGlobal("fetch", vi.fn(async () => ok(true)));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("keeps image bytes and alt out of drafts, public uploads and the mutation cache, including on failure", async () => {
  const user = userEvent.setup();
  const onPosted = vi.fn();
  const cache = client();
  render(<QueryClientProvider client={cache}><I18nProvider>
    <PostComposer parentId="root" currentUser={{ id: "alice", name: "Alice", isPrivate: true }} initialContent="Reply text" onPosted={onPosted} />
  </I18nProvider></QueryClientProvider>);
  await user.click(screen.getByRole("button", { name: "Add a reply image" }));
  const file = new File(["sample photo"], "photo.png", { type: "image/png" });
  await user.upload(await screen.findByLabelText("Add a reply image"), file);
  const alt = await screen.findByLabelText("Alt text");
  const submit = screen.getByRole("button", { name: "Reply" });
  expect(submit).toBeDisabled();
  await user.type(alt, "Sunset photo");
  const body = btoa("sample photo");
  const server = vi.mocked(fetch);
  server.mockRejectedValueOnce(new Error("offline"));
  await user.click(submit);
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(alt).toHaveValue("Sunset photo");
  expect(JSON.stringify(localStorage)).not.toContain(body);
  expect(JSON.stringify(localStorage)).not.toContain("Sunset photo");
  expect(cache.getMutationCache().getAll()).toHaveLength(0);
  await user.click(submit);
  await waitFor(() => expect(onPosted).toHaveBeenCalledOnce());
  expect(screen.queryByLabelText("Alt text")).toBeNull();
  const writes = server.mock.calls.filter(([, options]) => options?.method === "POST");
  expect(writes).toHaveLength(2);
  expect(writes.every(([url]) => String(url).includes("post.create"))).toBe(true);
  expect(JSON.parse(String(writes[1]?.[1]?.body))[0]).toMatchObject({
    parentId: "root", imageUrl: null, meta: { visibility: "inherit" },
    replyImage: { authorId: "alice", parentId: "root", mime: "image/png", alt: "Sunset photo", base64: body },
  });
});

it("rechecks every reveal, releases object URLs on close and keeps denied media hidden", async () => {
  const user = userEvent.setup();
  const revoke = vi.fn();
  const create = vi.fn(() => "blob:local");
  vi.stubGlobal("URL", class extends URL { static revokeObjectURL = revoke; static createObjectURL = create; });
  vi.mocked(fetch).mockResolvedValueOnce(ok({ alt: "Opening day", base64: btoa("photo") }))
    .mockRejectedValueOnce(new Error("post.replyMediaMissing"));
  render(<I18nProvider><ReplyImage id="r" viewerId="v" /></I18nProvider>);
  expect(fetch).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Show reply image" }));
  expect(await screen.findByAltText("Opening day")).toHaveAttribute("src", "blob:local");
  await user.click(screen.getByRole("button", { name: "Close" }));
  expect(revoke).toHaveBeenCalledWith("blob:local");
  await user.click(screen.getByRole("button", { name: "Show reply image" }));
  expect(await screen.findByText(/Image unavailable/)).toBeVisible();
  expect(screen.queryByAltText("Opening day")).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(create).toHaveBeenCalledOnce();
});
