import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { filterPickablePosts, type PickablePost } from "@/components/bookmark-post-picker";
import { CreateDisclosure } from "@/components/create-disclosure";
import { isPathTransition, titleKeyForPath } from "@/lib/route-transition";

import boardsSource from "../routes/_auth/boards.tsx?raw";
import bookmarksSource from "../routes/_auth/bookmarks.tsx?raw";
import eventsSource from "../routes/_auth/events.tsx?raw";
import exploreSource from "../routes/_auth/explore.tsx?raw";
import feedsSource from "../routes/_auth/feeds.tsx?raw";
import notificationsSource from "../routes/_auth/notifications.tsx?raw";
import projectsSource from "../routes/_auth/projects.tsx?raw";
import authRouteSource from "../routes/_auth/route.tsx?raw";
import settingsSource from "../routes/_auth/settings.tsx?raw";
import spacesSource from "../routes/_auth/spaces.tsx?raw";
import timeCapsuleSource from "../routes/_auth/time-capsule.tsx?raw";
import Loader from "../components/loader";

describe("A08 route transitions", () => {
  it("maps destinations to their optimistic title keys", () => {
    expect(titleKeyForPath("/live")).toBe("live.pageTitle");
    expect(titleKeyForPath("/bookmarks")).toBe("title.bookmarks");
    expect(titleKeyForPath("/common")).toBe("beta5.titleCommon");
    expect(titleKeyForPath("/common-ground")).toBe("title.commonGround");
    expect(titleKeyForPath("/messages/abc")).toBe("title.messages");
    expect(titleKeyForPath("/no-such-page")).toBeNull();
  });

  it("only treats a path change as a transition, not search params", () => {
    expect(isPathTransition("/home", "/live")).toBe(true);
    expect(isPathTransition("/settings", "/settings")).toBe(false);
    expect(isPathTransition("/bookmarks/", "/bookmarks")).toBe(false);
  });

  it("pending states are skeletons, not a full-screen session block", () => {
    const view = render(<Loader />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
    view.rerender(<Loader sessionCheck embedded />);
    expect(screen.getByRole("status")).toHaveTextContent("Checking your session");
    expect(screen.getByRole("status").querySelectorAll(".room-loader-row")).toHaveLength(3);
    // Initial session checks and authenticated transitions use different
    // skeletons. The latter must stay inside the persistent workspace shell.
    expect(authRouteSource).toContain("<Loader sessionCheck embedded />");
    expect(authRouteSource).toContain('<Loader embedded={mode === "workspace"} />');
    expect(authRouteSource).toContain("<Suspense fallback={fallback}><Outlet /></Suspense>");
    expect(authRouteSource).toContain("<SocialAppShell navigationPath={navigationPath}>{content}</SocialAppShell>");
    expect(authRouteSource).not.toContain("min-h-svh w-full max-w-xl items-center justify-center");
    expect(authRouteSource).toContain("onBeforeNavigate");
    expect(authRouteSource).toContain("document.title");
  });
});

describe("A09 information architecture", () => {
  it("groups the explore catalog with descriptions per section", () => {
    for (const heading of ["ia.community", "ia.createCollect", "ia.everyDay"]) {
      expect(exploreSource).toContain(heading);
    }
    // The easily confused trio is present with distinguishing copy.
    expect(exploreSource).toContain('to: "/common-ground"');
    expect(exploreSource).toContain('to: "/common"');
    expect(exploreSource).toContain('to: "/projects"');
    expect(exploreSource).toContain("desc:");
    // No section from the old flat catalog was dropped.
    for (const to of [
      "/events", "/local", "/spaces", "/feeds", "/boards",
      "/studio", "/daily", "/time-capsule", "/ask",
    ]) {
      expect(exploreSource).toContain(`to: "${to}"`);
    }
  });
});

describe("A10 list first, creation behind a button", () => {
  it("disclosure is collapsed by default and preserves form state", async () => {
    const user = userEvent.setup();
    render(
      <CreateDisclosure label="Create event">
        <label>
          Title
          <input />
        </label>
      </CreateDisclosure>,
    );
    const button = screen.getByRole("button", { name: /Create event/ });
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByLabelText("Title")).not.toBeVisible();

    await user.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    await user.type(screen.getByLabelText("Title"), "Meetup");

    await user.click(button);
    expect(screen.getByLabelText("Title")).not.toBeVisible();
    await user.click(button);
    expect(screen.getByLabelText("Title")).toHaveValue("Meetup");
  });

  it("every audited page puts creation/settings behind a disclosure", () => {
    for (const source of [
      bookmarksSource, eventsSource, spacesSource, boardsSource,
      feedsSource, projectsSource, timeCapsuleSource, notificationsSource,
    ]) {
      expect(source).toContain("CreateDisclosure");
    }
    // Notifications: the center sits behind a disclosure after the list.
    expect(notificationsSource.indexOf('label={t("beta5.notifCenter")}')).toBeGreaterThan(
      notificationsSource.indexOf("notifications.filterLabel"),
    );
    // Bookmarks: the saved-post list renders before the organize panel.
    expect(bookmarksSource.indexOf("<PostFeed")).toBeLessThan(
      bookmarksSource.indexOf('label={t("bookmarks.organize")}'),
    );
    // Projects: list renders before the create form.
    expect(projectsSource.indexOf("projects.data.map")).toBeLessThan(
      projectsSource.indexOf('label={t("unique.projectCreate")}'),
    );
  });
});

describe("A11 post picker instead of a manual Post ID", () => {
  const posts: PickablePost[] = [
    { id: "1", content: "Zażółć gęślą jaźń", author: { name: "Łukasz", username: "luk" } },
    { id: "2", content: "Plain post", author: { name: "Alex", username: "alex" } },
  ];

  it("filters by author and content, folding diacritics", () => {
    expect(filterPickablePosts(posts, "lukasz").map((p) => p.id)).toEqual(["1"]);
    expect(filterPickablePosts(posts, "zazolc").map((p) => p.id)).toEqual(["1"]);
    expect(filterPickablePosts(posts, "alex").map((p) => p.id)).toEqual(["2"]);
    expect(filterPickablePosts(posts, "")).toHaveLength(2);
    expect(filterPickablePosts(posts, "missing")).toHaveLength(0);
  });

  it("no page asks the user to type a post ID any more", () => {
    expect(bookmarksSource).not.toContain("bookmarks.postId");
    expect(bookmarksSource).toContain("BookmarkPostPicker");
    expect(boardsSource).not.toContain("extras.boardItemPostId");
    expect(boardsSource).toContain("BookmarkPostPicker");
  });
});

describe("A12 settings sections with URL", () => {
  it("validates a section search param and renders tab panels", () => {
    expect(settingsSource).toContain("optionalEnumParam(SETTINGS_SECTIONS)");
    for (const section of ["profile", "appearance", "discovery", "safety", "account", "activity"]) {
      expect(settingsSource).toContain(`id="settings-panel-${section}"`);
      expect(settingsSource).toContain(`hidden={section !== "${section}"}`);
    }
    expect(settingsSource).toContain('role="tablist"');
    expect(settingsSource).toContain("search: { section: id }");
    // Panels stay mounted so unsaved edits survive tab switches.
    expect(settingsSource).not.toContain('section === "profile" &&');
  });
});
