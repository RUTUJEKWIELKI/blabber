import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { Reveal } from "@/components/landing/reveal";
import { landingHead } from "@/routes/index";
import { trpc } from "@/utils/trpc";
import { routeTree } from "../routeTree.gen";

const authMocks = vi.hoisted(() => ({ useSession: vi.fn(), getSession: vi.fn() }));

vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: authMocks.useSession, getSession: authMocks.getSession },
  getSessionCached: (...args: unknown[]) => authMocks.getSession(...args),
}));

function renderLanding() {
  const queryClient = new QueryClient();
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ["/"] }),
    context: { queryClient, trpc },
  });

  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );

  return { router, user: userEvent.setup() };
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("incommon:language", "pl");
  document.documentElement.className = "";
  authMocks.useSession.mockReturnValue({ data: null, isPending: false });
  authMocks.getSession.mockResolvedValue({ data: null });
});

describe("public landing page", () => {
  it("landing uses the shared brand wordmark", async () => {
    renderLanding();

    expect(await screen.findByRole("heading", { name: "Krótkie wpisy. Prawdziwe rozmowy." })).toBeInTheDocument();
    const brandLink = within(await screen.findByRole("banner")).getByRole("link", { name: "incommon" });
    expect(brandLink.querySelector(".brand-wordmark")).toBeInTheDocument();
    expect(brandLink).toHaveClass("inline-flex", "min-h-11");
  });

  it("explains incommon honestly without unsupported claims", async () => {
    renderLanding();

    expect(await screen.findByRole("heading", { name: "Krótkie wpisy. Prawdziwe rozmowy." })).toBeInTheDocument();
    expect(screen.getByText(/Incommon to spokojny mikroblog/i)).toBeInTheDocument();
    expect(within(screen.getByRole("main")).getAllByText(/napisz pierwszy wpis/i).length).toBeGreaterThan(0);
    expect(screen.getByText("Przykładowa rozmowa")).toBeInTheDocument();
  });

  it("declares the landing language separately from the English app shell", async () => {
    renderLanding();

    expect(await screen.findByRole("heading", { name: "Krótkie wpisy. Prawdziwe rozmowy." })).toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveAttribute("lang", "pl");
  });

  it("create-account CTA opens registration", async () => {
    const { router, user } = renderLanding();

    const registerLink = await within(await screen.findByRole("main")).findByRole("link", { name: "Utwórz konto" });
    expect(registerLink).toHaveAttribute("href", "/register");
    await user.click(registerLink);
    await waitFor(() => expect(router.state.location.pathname).toBe("/register"));
  });

  it("sign-in link opens login", async () => {
    const { router, user } = renderLanding();

    const loginLink = await within(await screen.findByRole("main")).findByRole("link", { name: "Zaloguj się" });
    expect(loginLink).toHaveAttribute("href", "/login");
    await user.click(loginLink);
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
  });

  it("signed-in visitors can open Home", async () => {
    authMocks.useSession.mockReturnValue({
      data: {
        user: { id: "user-1", name: "Alex", email: "person@example.test" },
        session: { id: "session-1", userId: "user-1" },
      },
      isPending: false,
    });
    authMocks.getSession.mockResolvedValue({
      data: {
        user: { id: "user-1", name: "Alex", email: "person@example.test" },
        session: { id: "session-1", userId: "user-1" },
      },
    });
    const { router, user } = renderLanding();

    await user.click(await within(await screen.findByRole("main")).findByRole("link", { name: "Otwórz Home" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/home"));
  });

  it("header shows section anchors and account actions", async () => {
    renderLanding();

    const banner = within(await screen.findByRole("banner"));
    expect(banner.getByRole("link", { name: "Funkcje" })).toHaveAttribute("href", "#funkcje");
    expect(banner.getByRole("link", { name: "Jak to działa" })).toHaveAttribute("href", "#jak-to-dziala");
    expect(banner.getByRole("link", { name: "Podgląd" })).toHaveAttribute("href", "#podglad");
    expect(banner.getByRole("link", { name: "Utwórz konto" })).toHaveAttribute("href", "/register");
    expect(banner.getByRole("link", { name: "Zaloguj się" })).toHaveAttribute("href", "/login");
    expect(screen.getByRole("link", { name: "Przejdź do treści" })).toHaveAttribute("href", "#tresc");
  });

  it("signed-in header opens Home instead of sign-in", async () => {
    authMocks.useSession.mockReturnValue({
      data: { user: { id: "user-1", name: "Alex", email: "person@example.test" }, session: { id: "s-1", userId: "user-1" } },
      isPending: false,
    });
    renderLanding();

    const banner = within(await screen.findByRole("banner"));
    expect(banner.getByRole("link", { name: "Otwórz Home" })).toHaveAttribute("href", "/home");
    expect(banner.queryByRole("link", { name: "Zaloguj się" })).not.toBeInTheDocument();
  });

  it("footer states what incommon is and links to account pages", async () => {
    renderLanding();

    const footer = within(await screen.findByRole("contentinfo"));
    expect(footer.getByText("Mikroblog do krótkich wpisów i rozmów.")).toBeInTheDocument();
    expect(footer.getByRole("link", { name: "Główna" })).toHaveAttribute("href", "/home");
    expect(footer.getByRole("link", { name: "Utwórz konto" })).toHaveAttribute("href", "/register");
  });

  it("hero shows the primary period, calm lede, and honest product preview", async () => {
    renderLanding();

    const heading = await screen.findByRole("heading", { name: "Krótkie wpisy. Prawdziwe rozmowy." });
    expect(heading.querySelector("span")).toHaveClass("text-primary-text");
    expect(screen.getByText(/spokojny mikroblog/)).toBeInTheDocument();
    const preview = screen.getByLabelText("Podgląd aplikacji incommon");
    expect(within(preview).getByText("Przykładowa rozmowa")).toBeInTheDocument();
    expect(within(preview).getByText(/tylko u Ciebie/)).toBeInTheDocument();
    expect(within(await screen.findByRole("main")).getByRole("link", { name: "Zobacz, jak działa" })).toHaveAttribute("href", "#jak-to-dziala");
  });

  it("lets visitors like and reply in the local demo", async () => {
    const { user } = renderLanding();
    const demo = within(await screen.findByLabelText("Podgląd aplikacji incommon"));
    const like = demo.getByRole("button", { name: "Polub wpis" });
    await user.click(like);
    expect(like).toHaveAttribute("aria-pressed", "true");
    await user.click(like);
    expect(like).toHaveAttribute("aria-pressed", "false");
    const input = demo.getByRole("textbox", { name: "Twoja odpowiedź" });
    await user.type(input, "   ");
    const submit = demo.getByRole("button", { name: "Odpowiedz" });
    expect(submit).toHaveAttribute("aria-disabled", "true");
    await user.click(submit);
    expect(demo.getAllByRole("article")).toHaveLength(2);
    await user.type(input, "Spacer nad rzeką");
    await user.click(submit);
    expect(demo.getByText("Spacer nad rzeką")).toBeInTheDocument();
    expect(input).toHaveValue("");
  });

  it("pending session shows status without CTAs in hero or header", async () => {
    authMocks.useSession.mockReturnValue({ data: null, isPending: true });
    renderLanding();

    expect(await screen.findByText("Sprawdzamy status konta.")).toBeInTheDocument();
    expect(within(screen.getByRole("main")).queryByRole("link", { name: "Utwórz konto" })).not.toBeInTheDocument();
    expect(within(screen.getByRole("banner")).queryByRole("link", { name: "Utwórz konto" })).not.toBeInTheDocument();
    expect(within(screen.getByRole("banner")).queryByRole("link", { name: "Otwórz Home" })).not.toBeInTheDocument();
  });

  it("session error falls back to signed-out CTAs without a stuck status", async () => {
    authMocks.useSession.mockReturnValue({ data: null, isPending: false, error: { message: "unavailable" } });
    renderLanding();

    const main = within(await screen.findByRole("main"));
    expect(await main.findByRole("link", { name: "Utwórz konto" })).toBeInTheDocument();
    expect(screen.queryByText("Sprawdzamy status konta.")).not.toBeInTheDocument();
  });

  it("features section presents the flagship profile and supporting facts without invented claims", async () => {
    renderLanding();

    const section = within(await screen.findByRole("main")).getByText("Kogo chcesz czytać?").closest("section");
    expect(section).not.toBeNull();
    expect(within(section!).getByRole("heading", { name: "Profil, który jest Twój" })).toBeInTheDocument();
    expect(within(section!).getByRole("heading", { name: "Krótkie wpisy, prawdziwa rozmowa" })).toBeInTheDocument();
    expect(within(section!).getByRole("heading", { name: "Kanał i obserwowani" })).toBeInTheDocument();
    expect(within(section!).getByRole("heading", { name: "Zakładki, powiadomienia i hashtagi" })).toBeInTheDocument();
    expect(within(section!).getByRole("heading", { name: "Jasny, ciemny i systemowy motyw" })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/10\s?000|lorem|testimon/i);
    for (const link of within(section!).queryAllByRole("link")) {
      expect(link.getAttribute("href")).not.toMatch(/^https?:/);
    }
  });

  it("how it works lists the three real steps in order", async () => {
    renderLanding();

    const section = within(await screen.findByRole("main")).getByText("Jak to działa").closest("section");
    expect(section).not.toBeNull();
    const items = within(section!).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent("Załóż konto");
    expect(items[1]).toHaveTextContent("Uzupełnij profil");
    expect(items[2]).toHaveTextContent("Napisz pierwszy wpis");
    expect(items[2]).toHaveTextContent("Opublikuj krótki wpis na Home");
  });

  it("final CTA shows register button and login link for signed-out visitors", async () => {
    renderLanding();

    const heading = await screen.findByRole("heading", { name: "Zacznij od własnego profilu." });
    expect(heading.querySelector("span")).toHaveClass("text-primary-text");
    const section = heading.closest("section");
    expect(section).not.toBeNull();
    const cta = within(section!).getByRole("link", { name: "Utwórz konto" });
    expect(cta).toHaveAttribute("href", "/register");
    expect(cta).toHaveClass("bg-primary", "text-primary-foreground", "rounded-full");
    expect(within(section!).getByRole("link", { name: "Zaloguj się" })).toHaveAttribute("href", "/login");
  });

  it("final CTA shows Home button and no login link for signed-in visitors", async () => {
    authMocks.useSession.mockReturnValue({
      data: { user: { id: "user-1", name: "Alex", email: "person@example.test" }, session: { id: "s-1", userId: "user-1" } },
      isPending: false,
    });
    renderLanding();

    const heading = await screen.findByRole("heading", { name: "Zacznij od własnego profilu." });
    const section = heading.closest("section");
    expect(section).not.toBeNull();
    expect(within(section!).getByRole("link", { name: "Otwórz Home" })).toHaveAttribute("href", "/home");
    expect(within(section!).queryByRole("link", { name: "Zaloguj się" })).not.toBeInTheDocument();
  });

  it("landingHead declares exact title, description, and Open Graph meta", () => {
    const description = "Incommon to spokojny mikroblog: załóż konto, pisz krótkie wpisy, odpowiadaj, lajkuj i obserwuj ludzi, których chcesz czytać.";
    const head = landingHead();
    expect(head.meta).toEqual(
      expect.arrayContaining([
        { title: "incommon — Krótkie wpisy. Prawdziwe rozmowy." },
        { name: "description", content: description },
        { property: "og:title", content: "incommon — Krótkie wpisy. Prawdziwe rozmowy." },
        { property: "og:description", content: description },
        { property: "og:type", content: "website" },
        { property: "og:site_name", content: "incommon" },
        { name: "twitter:card", content: "summary_large_image" },
        { name: "twitter:title", content: "incommon — Krótkie wpisy. Prawdziwe rozmowy." },
        { name: "twitter:description", content: description },
      ]),
    );
    const ogImage = head.meta.find((m) => "property" in m && m.property === "og:image");
    expect(ogImage && "content" in ogImage ? ogImage.content : "").toMatch(/\/og\/default\.svg$/);
  });

  it("landing reveals a section once it enters the viewport", async () => {
    let observerCallback: IntersectionObserverCallback | undefined;
    window.IntersectionObserver = class {
      constructor(callback: IntersectionObserverCallback) {
        observerCallback = callback;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
      root = null;
      rootMargin = "";
      thresholds = [];
    } as unknown as typeof IntersectionObserver;

    render(
      <Reveal>
        <p>Treść sekcji</p>
      </Reveal>,
    );

    const revealed = screen.getByText("Treść sekcji").closest("[data-reveal]");
    expect(revealed).not.toHaveClass("is-visible");
    act(() => observerCallback?.([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver));
    expect(revealed).toHaveClass("is-visible");
  });

  it("landing reveal shows content immediately when reduced motion is preferred", async () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() });

    try {
      render(
        <Reveal>
          <p>Treść dostępna od razu</p>
        </Reveal>,
      );

      expect(screen.getByText("Treść dostępna od razu").closest("[data-reveal]")).toHaveClass("is-visible");
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it("theme starts light and both theme options can be selected", async () => {
    const { user } = renderLanding();

    await waitFor(() => expect(document.documentElement).toHaveClass("light"));
    await user.click(screen.getByRole("button", { name: "Przełącz motyw" }));
    await user.click(await screen.findByRole("menuitem", { name: "Ciemny" }));
    await waitFor(() => expect(document.documentElement).toHaveClass("dark"));

    await user.click(screen.getByRole("button", { name: "Przełącz motyw" }));
    await user.click(await screen.findByRole("menuitem", { name: "Jasny" }));
    await waitFor(() => expect(document.documentElement).toHaveClass("light"));
  });
});
