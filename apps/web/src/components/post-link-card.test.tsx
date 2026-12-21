import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PostMedia } from "./post-extras";
import type { FeedPost } from "./post-card";
import { PostLinkCard } from "./post-link-card";

describe("post link cards", () => {
  it("shows a recognizable host and metadata without loading external thumbnails", () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    try {
      render(<PostMedia post={{
        id: "fixture",
        linkUrl: "https://example.test/guide?page=4",
        linkTitle: "The reading list",
        linkDescription: "Notes for the next gathering",
        linkImage: "https://images.example.test/pixel.png",
        imageUrl: "/illustration.png",
        imageAlt: "Attached illustration",
      } as FeedPost} />);
      const card = screen.getByRole("link", { name: "The reading list example.test" });
      expect(card).toHaveAccessibleDescription("Notes for the next gathering");
      expect(card).toHaveAttribute("href", "https://example.test/guide?page=4");
      expect(card).toHaveAttribute("target", "_blank");
      expect(card).toHaveAttribute("rel", "noopener noreferrer nofollow ugc");
      expect(card).toHaveAttribute("referrerpolicy", "no-referrer");
      expect(within(card).getByText("example.test")).toBeVisible();
      expect(within(card).queryByRole("img", { hidden: true })).not.toBeInTheDocument();
      expect(document.querySelector('img[src*="images.example.test"]')).toBeNull();
      expect(screen.getByRole("img", { name: "Attached illustration" })).toHaveAttribute("src", "/illustration.png");
      expect(fetch).not.toHaveBeenCalled();
    } finally { fetch.mockRestore(); }
  });

  it("shows a useful path for bare links, without displaying the query or fragment", () => {
    render(<PostLinkCard href="https://example.test/articles/latest?filter=value#notes" title=" " />);
    expect(screen.getByRole("link", { name: "/articles/latest example.test" })).toBeVisible();
    expect(screen.queryByText(/filter=value|#notes/)).not.toBeInTheDocument();
  });

  it("uses the host once when only a domain was supplied", () => {
    render(<PostLinkCard href="https://example.test" />);
    const card = screen.getByRole("link", { name: "example.test" });
    expect(within(card).getAllByText("example.test")).toHaveLength(1);
  });

  it.each(["not a URL", "mailto:story@example.test", "https://reader@example.test/path"])("does not render a link for invalid or credentialed input (%s)", (href) => {
    render(<PostLinkCard href={href} title="An article" />);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.queryByText("An article")).not.toBeInTheDocument();
  });
});
