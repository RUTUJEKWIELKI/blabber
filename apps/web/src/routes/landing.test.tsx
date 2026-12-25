import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { LANGUAGE_NAMES, SUPPORTED_LANGUAGES, translate, type MessageKey } from "@/lib/i18n";
import { legalUiCopy } from "@/lib/i18n/legal-ui";
import { compareHeading } from "@/lib/i18n/compare-heading";
import { landingHead } from "@/routes/index";
import { trpc } from "@/utils/trpc";
import { routeTree } from "../routeTree.gen";

const authMocks = vi.hoisted(() => ({ useSession: vi.fn(), getSession: vi.fn() }));

vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: authMocks.useSession, getSession: authMocks.getSession },
  getSessionCached: (...args: unknown[]) => authMocks.getSession(...args),
}));

function t(key: MessageKey) {
  return translate("pl", key);
}

function signIn() {
  const data = {
    user: { id: "user-1", name: "Alex", username: "alex", email: "person@example.test" },
    session: { id: "session-1", userId: "user-1" },
  };
  authMocks.useSession.mockReturnValue({ data, isPending: false });
  authMocks.getSession.mockResolvedValue({ data });
}

async function header() {
  const nav = await screen.findByRole("navigation", { name: t("landing.navLabel") });
  return nav.closest("header")!;
}

async function hero() {
  const heading = await screen.findByRole("heading", { level: 1 });
  return within(heading.closest("section")!);
}

function renderLanding(access: "open" | "invite" | "unknown" = "open") {
  // Seed the same tRPC cache entry as production, without contacting a server.
  const queryClient = new QueryClient({ defaultOptions: { queries: { enabled: false } } });
  if (access !== "unknown") {
    queryClient.setQueryData(trpc.beta.config.queryKey(), { inviteOnly: access === "invite" });
  }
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

  return { router, user: userEvent.setup(), queryClient };
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("incommon:language", "pl");
  document.documentElement.className = "";
  authMocks.useSession.mockReturnValue({ data: null, isPending: false });
  authMocks.getSession.mockResolvedValue({ data: null });
});

describe("public landing page", () => {
  it("links guests to public policies, cookie settings, and the platform comparison", async () => {
    renderLanding();
    const labels = legalUiCopy("pl");
    const policyNav = within(await screen.findByRole("navigation", { name: labels.library }));
    for (const [name, path] of [[labels.terms, "/terms"], [labels.privacy, "/privacy"], [labels.guidelines, "/community-guidelines"], [labels.cookies, "/cookies"], [compareHeading("pl").navLabel, "/compare"]]) {
      expect(policyNav.getByRole("link", { name })).toHaveAttribute("href", path);
    }
  });

  it("landing uses the shared brand wordmark", async () => {
    renderLanding();

    const brandLink = within(await header()).getByRole("link", { name: "incommon" });
    expect(brandLink.querySelector(".brand-wordmark")).toBeInTheDocument();
    expect(brandLink).toHaveAttribute("href", "/");
  });

  it("explains incommon with a localized story and an explicitly labeled demo", async () => {
    renderLanding();

    const heading = await screen.findByRole("heading", { level: 1 });
    expect(heading).toHaveAccessibleName("Dobra rozmowa od czegoś się zaczyna.");
    expect((await hero()).getByText("Wrzuć krótki wpis, pogadaj w wiadomościach albo poznaj kogoś przez jego profil. Nic nie musisz instalować.")).toBeInTheDocument();
    expect(screen.getByRole("figure", { name: t("landing.demo.label") })).toHaveAttribute("id", "podglad");
    expect(document.body.textContent).not.toMatch(/10\s?000|lorem|testimon/i);
  });

  it("declares the landing language separately from the English app shell", async () => {
    renderLanding();

    // The router's pending screen has its own main landmark before the page mounts.
    const heading = await screen.findByRole("heading", { level: 1 });
    const main = screen.getByRole("main");
    expect(main).toContainElement(heading);
    expect(main).toHaveAttribute("lang", "pl");
  });

  it("create-account CTA opens registration", async () => {
    const { router, user } = renderLanding();

    const registerLink = (await hero()).getByRole("link", { name: "Utwórz konto" });
    expect(registerLink).toHaveAttribute("href", "/register");
    await user.click(registerLink);
    await waitFor(() => expect(router.state.location.pathname).toBe("/register"));
  });

  it("sign-in link opens login", async () => {
    const { router, user } = renderLanding();

    const loginLink = (await hero()).getByRole("link", { name: "Zaloguj się" });
    expect(loginLink).toHaveAttribute("href", "/login");
    await user.click(loginLink);
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
  });

  it("signed-in visitors stay on the landing page until they open Home", async () => {
    signIn();
    const { router, user } = renderLanding();

    const home = (await hero()).getByRole("link", { name: t("landing.openHome") });
    expect(router.state.location.pathname).toBe("/");
    await user.click(home);
    await waitFor(() => expect(router.state.location.pathname).toBe("/home"));
  });

  it("header shows section anchors and account actions", async () => {
    renderLanding();

    const banner = within(await header());
    expect(banner.getByRole("link", { name: t("landing.features") })).toHaveAttribute("href", "#funkcje");
    expect(banner.getByRole("link", { name: t("landing.howItWorks") })).toHaveAttribute("href", "#jak-to-dziala");
    expect(banner.getByRole("link", { name: "Podgląd" })).toHaveAttribute("href", "#podglad");
    expect(banner.getByRole("link", { name: "Utwórz konto" })).toHaveAttribute("href", "/register");
    expect(banner.getByRole("link", { name: "Zaloguj się" })).toHaveAttribute("href", "/login");
    for (const link of screen.getAllByRole("link")) {
      const href = link.getAttribute("href");
      expect(href).toMatch(/^(?:#|\/(?!\/))/);
      if (href?.startsWith("#")) expect(document.getElementById(href.slice(1))).toBeInTheDocument();
    }
  });

  it("puts the skip link first and gives it a focusable main destination", async () => {
    const { user } = renderLanding();
    const skip = await screen.findByRole("link", { name: "Przejdź do treści" });
    await user.tab();
    expect(skip).toHaveFocus();
    expect(skip).toHaveAttribute("href", "#tresc");
    const main = screen.getByRole("main");
    expect(main).toHaveAttribute("id", "tresc");
    expect(main).toHaveAttribute("tabindex", "-1");
  });

  it("signed-in header and footer open Home instead of sign-in", async () => {
    signIn();
    renderLanding();

    for (const landmark of [await header(), screen.getByRole("contentinfo")]) {
      expect(within(landmark).getByRole("link", { name: t("landing.openHome") })).toHaveAttribute("href", "/home");
      expect(within(landmark).queryByRole("link", { name: "Zaloguj się" })).not.toBeInTheDocument();
    }
  });

  it("links to actual public docs for self-hosting and developer integrations", async () => {
    renderLanding();

    const builders = within(await screen.findByRole("region", { name: "Zrób to po swojemu" }));
    expect(builders.getByRole("link", { name: "Dokumentacja" })).toHaveAttribute("href", "/docs");
    expect(builders.getByRole("link", { name: "Uruchom własną instancję" })).toHaveAttribute("href", "/docs/self-hosting");
    expect(builders.getByRole("link", { name: "Twórz z API" })).toHaveAttribute("href", "/docs/apps-and-games");
  });

  it("footer states what incommon is and links to account and support pages", async () => {
    renderLanding();

    const footer = within(await screen.findByRole("contentinfo"));
    expect(footer.getByText(t("landing.footerTagline"))).toBeInTheDocument();
    expect(footer.getByRole("link", { name: t("nav.homeShort") })).toHaveAttribute("href", "/home");
    expect(footer.getByRole("link", { name: "Utwórz konto" })).toHaveAttribute("href", "/register");
    expect(footer.getByRole("link", { name: "Zaloguj się" })).toHaveAttribute("href", "/login");
    expect(footer.getByRole("link", { name: t("beta7.navChangelog") })).toHaveAttribute("href", "/changelog");
    expect(footer.getByRole("link", { name: t("beta7.navHelp") })).toHaveAttribute("href", "/help");
  });

  it("keeps local reactions when navigating between demo views without leaving the landing", async () => {
    const { user, router } = renderLanding();
    const demo = within(await screen.findByRole("figure", { name: t("landing.demo.label") }));
    const like = demo.getByRole("button", { name: t("landing.demoLikePost") });
    const save = demo.getByRole("button", { name: t("landing.demoSavePost") });
    expect(save).toHaveAttribute("aria-pressed", "false");
    await user.click(save);
    expect(save).toHaveAttribute("aria-pressed", "true");
    await user.click(save);
    expect(save).toHaveAttribute("aria-pressed", "false");
    await user.click(like);
    expect(like).toHaveAttribute("aria-pressed", "true");
    await user.click(demo.getByRole("tab", { name: t("landing.demo.messages") }));
    await user.click(demo.getByRole("tab", { name: t("landing.demo.feed") }));
    const liked = demo.getByRole("button", { name: t("landing.demoLikePost") });
    expect(liked).toHaveAttribute("aria-pressed", "true");
    await user.click(liked);
    expect(liked).toHaveAttribute("aria-pressed", "false");
    expect(router.state.location.pathname).toBe("/");
  });

  it("pending session shows a status and no account actions, even when invites are required", async () => {
    authMocks.useSession.mockReturnValue({ data: null, isPending: true });
    renderLanding("invite");

    expect(await screen.findByText(t("landing.checkingAccount"))).toBeInTheDocument();
    expect(document.querySelector('a[href="/register"], a[href="/login"], a[href="/home"]')).toBeNull();
    expect(screen.queryByRole("textbox", { name: t("beta7.waitlistEmail") })).not.toBeInTheDocument();
  });

  it("session error falls back to signed-out CTAs without a stuck status", async () => {
    authMocks.useSession.mockReturnValue({ data: null, isPending: false, error: { message: "unavailable" } });
    renderLanding();

    expect((await hero()).getByRole("link", { name: "Utwórz konto" })).toBeInTheDocument();
    expect(screen.queryByText(t("landing.checkingAccount"))).not.toBeInTheDocument();
  });

  it("presents the three parts of the story in order and links to the games guide", async () => {
    renderLanding();

    const story = within(await screen.findByRole("region", { name: t("landing.story.title") }));
    const items = within(story.getAllByRole("list")[0]!).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    const titles = ["landing.story.feedTitle", "landing.story.conversationTitle", "landing.story.profileTitle"] as const;
    titles.forEach((key, index) => {
      expect(within(items[index]!).getByRole("heading", { level: 3, name: t(key) })).toBeInTheDocument();
    });
    expect(story.getByRole("link")).toHaveAttribute("href", "/docs/apps-and-games");
  });

  it("final CTA shows registration and sign-in for open registration, not a closed beta form", async () => {
    renderLanding();

    const section = (await screen.findByText(t("beta7.landingBodyOpen"))).closest("section")!;
    expect(section).toHaveAttribute("id", "jak-to-dziala");
    expect(within(section).getByRole("link", { name: "Utwórz konto" })).toHaveAttribute("href", "/register");
    expect(within(section).getByRole("link", { name: "Zaloguj się" })).toHaveAttribute("href", "/login");
    expect(within(section).queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("final CTA shows Home and no waitlist or guest links for signed-in visitors", async () => {
    signIn();
    renderLanding("invite");

    const cta = await screen.findByRole("region", { name: t("beta7.landingTitleMember") });
    expect(cta).toHaveAttribute("id", "jak-to-dziala");
    const section = within(cta);
    expect(section.getByRole("link", { name: t("landing.openHome") })).toHaveAttribute("href", "/home");
    expect(screen.queryByRole("textbox", { name: t("beta7.waitlistEmail") })).not.toBeInTheDocument();
    expect(document.querySelector('a[href="/register"], a[href="/login"]')).toBeNull();
  });

  it("distinguishes an invite-only waitlist from registration with a code", async () => {
    const { user } = renderLanding("invite");

    const email = await screen.findByRole("textbox", { name: t("beta7.waitlistEmail") });
    const section = within(email.closest("section")!);
    expect(section.getByText(t("beta7.landingBodyInvite"))).toBeInTheDocument();
    expect(section.getByRole("link", { name: t("beta7.haveInvite") })).toHaveAttribute("href", "/register");
    expect(screen.queryByRole("link", { name: "Utwórz konto" })).not.toBeInTheDocument();
    const join = section.getByRole("button", { name: t("beta7.waitlistJoin") });
    expect(join).toBeDisabled();
    await user.type(email, "reader@example.test");
    expect(join).toBeEnabled();
  });

  it.each([
    { already: false, message: "beta7.waitlistJoined" },
    { already: true, message: "beta7.waitlistAlready" },
  ] as const)("keeps the waitlist draft on failure, then reports $message on retry", async ({ already, message }) => {
    const attempts: unknown[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (!url.includes("/trpc/beta.joinWaitlist")) return Response.json({ result: { data: null } });
      const body = JSON.parse(String(init?.body));
      attempts.push(body[0] ?? body);
      if (attempts.length === 1) throw new TypeError("Offline");
      return Response.json([{ result: { data: { ok: true, already, status: "waiting" } } }]);
    });
    try {
      const { user } = renderLanding("invite");
      const email = await screen.findByRole("textbox", { name: t("beta7.waitlistEmail") });
      const note = screen.getByRole("textbox", { name: t("beta7.waitlistNote") });
      const submit = screen.getByRole("button", { name: t("beta7.waitlistJoin") });

      await user.type(email, "reader@example.test");
      await user.type(note, "  Sketching  ");
      await user.click(submit);
      expect(await screen.findByRole("alert")).toHaveTextContent(t("beta7.waitlistError"));
      expect(email).toHaveValue("reader@example.test");
      expect(note).toHaveValue("  Sketching  ");

      await user.click(submit);
      expect(await screen.findByText(t(message))).toHaveAttribute("role", "status");
      expect(email).not.toBeInTheDocument();
      const input = { email: "reader@example.test", note: "Sketching" };
      expect(attempts).toEqual([input, input]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("does not claim registration is open before beta config arrives", async () => {
    const { queryClient } = renderLanding("unknown");

    expect((await hero()).getByRole("link", { name: t("beta7.checkAccess") })).toHaveAttribute("href", "/register");
    expect(screen.getByText(t("beta7.landingBodyUnknown"))).toBeInTheDocument();
    expect(screen.queryByText(t("beta7.landingBodyOpen"))).not.toBeInTheDocument();
    queryClient.setQueryData(trpc.beta.config.queryKey(), { inviteOnly: true });
    expect(await screen.findByRole("textbox", { name: t("beta7.waitlistEmail") })).toBeInTheDocument();
    expect(screen.queryByText(t("beta7.landingBodyUnknown"))).not.toBeInTheDocument();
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
        { property: "og:image:type", content: "image/png" },
        { property: "og:image:width", content: "1200" },
        { property: "og:image:height", content: "630" },
        { name: "twitter:card", content: "summary_large_image" },
        { name: "twitter:title", content: "incommon — Krótkie wpisy. Prawdziwe rozmowy." },
        { name: "twitter:description", content: description },
      ]),
    );
    const ogImage = head.meta.find((m) => "property" in m && m.property === "og:image");
    const image = ogImage && "content" in ogImage ? ogImage.content : "";
    expect(image).toMatch(/\/og\/default\.png\?v=2$/);
    expect(head.meta).toContainEqual({ name: "twitter:image", content: image });
  });

  it("shows story and account actions immediately with reduced motion and no viewport observer", async () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    vi.stubGlobal("matchMedia", vi.fn().mockImplementation((query: string) => ({
      matches: query === "(prefers-reduced-motion: reduce)",
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })));
    try {
      renderLanding();
      expect(await screen.findByRole("heading", { name: t("landing.story.title") })).toBeVisible();
      expect(screen.getByText(t("beta7.landingBodyOpen"))).toBeVisible();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("filters native names and codes and clears the search on reopen", async () => {
    const { user } = renderLanding();
    const trigger = within(await header()).getByRole("button", { name: "Język: Polski" });
    await user.click(trigger);
    const search = await screen.findByRole("searchbox");
    await user.type(search, "portugues");
    expect(screen.getAllByRole("menuitemradio")).toHaveLength(1);
    expect(screen.getByRole("menuitemradio")).toHaveAttribute("lang", "pt-BR");
    await user.type(search, "xyz");
    expect(screen.queryAllByRole("menuitemradio")).toHaveLength(0);
    await user.keyboard("{Escape}");
    await user.click(trigger);
    const reopened = await screen.findByRole("searchbox");
    expect(reopened).toHaveValue("");
    await user.type(reopened, "zh-hant{Enter}");
    await waitFor(() => expect(localStorage.getItem("incommon:language")).toBe("zh-Hant"));
  });

  it("offers every supported language to guests and carries their choice into login", async () => {
    const { user, router } = renderLanding();
    const menuButton = within(await header()).getByRole("button", { name: "Język: Polski" });
    await user.click(menuButton);
    const menu = within(await screen.findByRole("menu"));
    expect(menu.getAllByRole("menuitemradio")).toHaveLength(SUPPORTED_LANGUAGES.length);
    for (const language of SUPPORTED_LANGUAGES) {
      const item = menu.getByRole("menuitemradio", { name: LANGUAGE_NAMES[language] });
      expect(item).toHaveAttribute("lang", language);
      expect(item).toHaveAttribute("aria-checked", String(language === "pl"));
    }
    await user.keyboard("{Escape}");
    await waitFor(() => expect(menuButton).toHaveFocus());
    expect(localStorage.getItem("incommon:language")).toBe("pl");

    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("menuitemradio", { name: "English" }));
    expect(document.documentElement.lang).toBe("en");
    expect(localStorage.getItem("incommon:language")).toBe("en");
    const nav = await screen.findByRole("navigation", { name: translate("en", "landing.navLabel") });
    await user.click(within(nav.closest("header")!).getByRole("link", { name: "Sign in" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(await screen.findByRole("button", { name: "Language: English" })).toBeVisible();
    expect(await screen.findByLabelText("Password")).toBeVisible();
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
