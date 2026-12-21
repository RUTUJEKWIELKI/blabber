import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { FollowAction, FollowButton } from "./follow-button";

const { toggleFollow, toastSuccess, toastError } = vi.hoisted(() => ({
  toggleFollow: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@/utils/trpc", () => ({
  trpc: {
    user: {
      toggleFollow: {
        mutationOptions: (options: object) => ({ ...options, mutationFn: toggleFollow }),
      },
    },
  },
}));
vi.mock("sonner", () => ({ toast: { success: toastSuccess, error: toastError } }));

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.setItem("incommon:language", "en");
});

function renderPerson({ isFollowing = false, requested = false } = {}) {
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  render(
    <QueryClientProvider client={client}>
      <FollowButton userId="alex" name="Alex" isFollowing={isFollowing} requested={requested} />
    </QueryClientProvider>,
  );
  return { invalidate, user: userEvent.setup() };
}

describe("Follow control", () => {
  it.each([
    [false, false, "Follow Alex", "Follow", "false"],
    [true, false, "Unfollow Alex", "Following", "true"],
    [false, true, "Cancel follow request to Alex", "Requested", "true"],
  ] as const)("keeps the accessible action and visible state separate (%s, %s)", (isFollowing, requested, name, label, pressed) => {
    renderPerson({ isFollowing, requested });
    const button = screen.getByRole("button", { name });
    expect(button).toHaveTextContent(label);
    expect(button).toHaveAttribute("aria-pressed", pressed);
    expect(button.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("keeps its visible label and accessible name while saving a request", async () => {
    const response = Promise.withResolvers<{ requested: boolean; following: boolean }>();
    toggleFollow.mockReturnValueOnce(response.promise);
    const { user, invalidate } = renderPerson();
    await user.tab();
    const button = screen.getByRole("button", { name: "Follow Alex" });
    expect(button).toHaveFocus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(button).toBeDisabled());
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button).toHaveAccessibleName("Follow Alex");
    expect(button).toHaveTextContent(/^Follow$/);
    expect(button.querySelector("svg")).toHaveClass("motion-safe:animate-spin");
    await user.click(button);
    expect(toggleFollow).toHaveBeenCalledExactlyOnceWith({ userId: "alex" }, expect.anything());
    expect(invalidate).not.toHaveBeenCalled();
    response.resolve({ requested: true, following: false });
    await waitFor(() => expect(button).toBeEnabled());
    expect(button).not.toHaveAttribute("aria-busy");
    expect(toastSuccess).toHaveBeenCalledWith("Follow request sent to Alex");
    expect(invalidate).toHaveBeenCalledTimes(1);
  });

  it("re-enables the existing action without invalidating the cache when saving fails", async () => {
    toggleFollow.mockRejectedValueOnce(new Error("Unavailable"));
    const { user, invalidate } = renderPerson({ requested: true });
    const button = screen.getByRole("button", { name: "Cancel follow request to Alex" });
    await user.click(button);
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
    expect(button).toHaveTextContent("Requested");
    expect(button).toBeEnabled();
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("does not turn a one-way Follow Back action into a pressed toggle", async () => {
    const follow = vi.fn();
    render(<FollowAction onClick={follow}>Follow back</FollowAction>);
    const button = screen.getByRole("button", { name: "Follow back" });
    expect(button).not.toHaveAttribute("aria-pressed");
    await userEvent.click(button);
    expect(follow).toHaveBeenCalledTimes(1);
  });
});
