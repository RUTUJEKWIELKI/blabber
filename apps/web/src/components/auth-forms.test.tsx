import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { trpc } from "@/utils/trpc";
import { routeTree } from "../routeTree.gen";

const authMocks = vi.hoisted(() => ({
  useSession: vi.fn(),
  getSession: vi.fn(),
  signInEmail: vi.fn(),
  signUpEmail: vi.fn(),
}));

vi.mock("@/lib/auth-client", () => ({
  authClient: {
    useSession: authMocks.useSession,
    getSession: authMocks.getSession,
    signIn: { email: authMocks.signInEmail },
    signUp: { email: authMocks.signUpEmail },
  },
  getSessionCached: (...args: unknown[]) => authMocks.getSession(...args),
}));

function renderAt(path: string) {
  const queryClient = new QueryClient();
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
    context: { queryClient, trpc },
  });

  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );

  return { router, user: userEvent.setup() };
}

async function fillRegistrationForm(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByLabelText("Name"), "Alex Example");
  await user.type(screen.getByLabelText("Username"), " Alex_Example ");
  await user.type(screen.getByLabelText("Email"), "person@example.test");
  await user.type(screen.getByLabelText("Password"), "correct-horse-battery");
  await user.type(screen.getByLabelText("Confirm password"), "correct-horse-battery");
}

async function openOptionalProfileDetails(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: /profile details/i }));
}

async function fillOptionalProfileFields(user: ReturnType<typeof userEvent.setup>) {
  await openOptionalProfileDetails(user);
  fireEvent.change(screen.getByLabelText(/Date of birth \(optional\)/), { target: { value: "1990-05-17" } });
  await user.click(screen.getByLabelText(/Gender \(optional\)/));
  await user.click(await screen.findByRole("option", { name: "Female" }));
  await user.type(screen.getByLabelText(/Phone number \(optional\)/), "+48 123 456 789");
  await user.type(screen.getByLabelText(/Country \(optional\)/), " Poland ");
  await user.type(screen.getByLabelText(/City \(optional\)/), "Warsaw");
  await user.type(screen.getByLabelText(/Website \(optional\)/), "https://example.com/alex");
  await user.type(screen.getByLabelText(/Bio \(optional\)/), "Hello from Warsaw");
}

const expectedSignUpPayload = {
  isBusiness: false,
  name: "Alex Example",
  username: "alex_example",
  email: "person@example.test",
  password: "correct-horse-battery",
};

const expectedOptionalSignUpPayload = {
  ...expectedSignUpPayload,
  dateOfBirth: new Date("1990-05-17T12:00:00.000Z"),
  gender: "Female",
  phoneNumber: "+48 123 456 789",
  country: "Poland",
  city: "Warsaw",
  website: "https://example.com/alex",
  bio: "Hello from Warsaw",
};

beforeEach(() => {
  window.localStorage.setItem("incommon:language", "en");
  authMocks.useSession.mockReturnValue({ data: null, isPending: false });
  authMocks.getSession.mockResolvedValue({
    data: {
      user: { id: "user-1", name: "Alex Example", username: "alex_example", email: "person@example.test" },
      session: { id: "session-1", userId: "user-1" },
    },
  });
  authMocks.signInEmail.mockReset();
  authMocks.signUpEmail.mockReset();
});

describe("auth routes", () => {
  it.each(["/login", "/register"])("keeps typed fields and the destination when switching language on %s", async (path) => {
    const invite = path === "/register" ? "&invite=demo" : "";
    const { router, user } = renderAt(`${path}?returnTo=%2Fdevelopers${invite}`);
    const email = await screen.findByLabelText("Email");
    const password = screen.getByLabelText("Password");
    const href = router.state.location.href;
    await user.type(email, "someone@example.test");
    await user.type(password, "sample-password");

    await user.click(screen.getByRole("button", { name: "Language: English" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Polski" }));
    expect(await screen.findByRole("button", { name: "Język: Polski" })).toBeVisible();
    expect(screen.getByLabelText("E-mail")).toHaveValue("someone@example.test");
    expect(screen.getByLabelText("Hasło")).toHaveValue("sample-password");
    if (path === "/register") expect(screen.getByDisplayValue("demo")).toBeVisible();
    expect(router.state.location.href).toBe(href);
    expect(document.documentElement.lang).toBe("pl");
    expect(authMocks.signInEmail).not.toHaveBeenCalled();
    expect(authMocks.signUpEmail).not.toHaveBeenCalled();
  });

  it("auth shell renders the accessible brand wordmark", async () => {
    await renderAt("/login");

    const brandLink = await screen.findByRole("link", { name: "incommon" });
    expect(brandLink.querySelector(".brand-wordmark")).toBeInTheDocument();
    expect(brandLink).toHaveClass("inline-flex", "min-h-11");
  });

  it("login page shows labeled email and password fields", async () => {
    await renderAt("/login");

    expect(await screen.findByRole("heading", { name: "Welcome back" })).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toBeInTheDocument();
    expect(screen.getByLabelText("Password")).toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveAttribute("lang", "en");
    expect(screen.getByLabelText("Email")).toHaveClass("min-h-11", "text-base");
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
  });

  it("registration page shows labeled name, email, and password fields", async () => {
    await renderAt("/register");

    expect(await screen.findByLabelText("Name")).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toBeInTheDocument();
    expect(screen.getByLabelText("Password")).toBeInTheDocument();
  });

  it("registration page hides optional profile fields behind a toggle", async () => {
    const { user } = await renderAt("/register");

    expect(await screen.findByLabelText("Name")).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toBeInTheDocument();
    expect(screen.getByLabelText("Password")).toBeInTheDocument();
    expect(screen.getByLabelText("Confirm password")).toBeInTheDocument();
    expect(screen.getByLabelText("Username")).toBeRequired();
    expect(screen.queryByLabelText(/Date of birth/)).not.toBeInTheDocument();

    await openOptionalProfileDetails(user);

    expect(screen.getAllByLabelText("Username")).toHaveLength(1);
    expect(screen.getByLabelText(/Date of birth \(optional\)/)).toHaveAttribute("type", "date");
    expect(screen.getByLabelText(/Gender \(optional\)/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Phone number \(optional\)/)).toHaveAttribute("type", "tel");
    expect(screen.getByLabelText(/Country \(optional\)/)).toBeInTheDocument();
    expect(screen.getByLabelText(/City \(optional\)/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Website \(optional\)/)).toHaveAttribute("type", "url");
    expect(screen.getByLabelText(/Bio \(optional\)/)).toBeInTheDocument();
  });

  it("invalid sign-in input shows validation errors without an auth request", async () => {
    const { router, user } = await renderAt("/login");

    await user.type(await screen.findByLabelText("Email"), "not-an-email");
    await user.type(await screen.findByLabelText("Password"), "short");
    await user.keyboard("{Enter}");

    expect(await screen.findByText("Invalid email address")).toBeInTheDocument();
    // No length minimum at sign-in: existing shorter passwords must
    // keep working, so "short" is not a client-side error here.
    expect(screen.queryByText("Password must be at least 12 characters")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Email")).toHaveAccessibleDescription("Invalid email address");
    expect(screen.getByText("Invalid email address")).toHaveAttribute("role", "alert");
    expect(authMocks.signInEmail).not.toHaveBeenCalled();
    expect(router.state.location.pathname).toBe("/login");
  });

  it("associates registration validation messages with their fields", async () => {
    const { user } = await renderAt("/register");

    await user.click(await screen.findByRole("button", { name: "Sign Up" }));

    const nameField = screen.getByLabelText("Name");
    expect(nameField).toHaveAttribute("aria-invalid", "true");
    expect(nameField).toHaveAccessibleDescription("Name must be at least 2 characters");
    expect(screen.getByText("Name must be at least 2 characters")).toHaveAttribute("role", "alert");
  });

  it("login and registration pages link to each other", async () => {
    const { router, user } = await renderAt("/login");

    await user.click(await screen.findByRole("link", { name: "Sign up" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/register"));
    await user.click(await screen.findByRole("link", { name: "Sign in" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
  });

  it("rejected credentials show an error without navigating", async () => {
    authMocks.signInEmail.mockImplementation(async (_credentials, callbacks) => {
      callbacks.onError({ error: { message: "Email or password is incorrect", statusText: "Unauthorized" } });
    });
    const { router, user } = await renderAt("/login");

    await user.type(await screen.findByLabelText("Email"), "person@example.test");
    await user.type(await screen.findByLabelText("Password"), "correct-horse-battery");
    await user.click(within(screen.getByRole("main")).getByRole("button", { name: "Sign In" }));

    expect(await screen.findByText("Email or password is incorrect")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/login");
  });

  it("allows retry after a rejected sign-in request", async () => {
    authMocks.signInEmail
      .mockRejectedValueOnce(new Error("network unavailable"))
      .mockImplementationOnce(async (_credentials, callbacks) => callbacks.onSuccess({}));
    const { router, user } = await renderAt("/login");

    await user.type(await screen.findByLabelText("Email"), "person@example.test");
    await user.type(screen.getByLabelText("Password"), "correct-horse-battery");
    const signInButton = within(screen.getByRole("main")).getByRole("button", { name: "Sign In" });
    await user.click(signInButton);

    expect(await screen.findByRole("alert")).toHaveTextContent(/could not sign in/i);
    expect(authMocks.signInEmail).toHaveBeenNthCalledWith(
      1,
      { email: "person@example.test", password: "correct-horse-battery" },
      expect.any(Object),
    );
    await user.click(signInButton);
    await waitFor(() => expect(router.state.location.pathname).toBe("/home"));
    expect(authMocks.signInEmail).toHaveBeenCalledTimes(2);
  });

  it("allows retry after a rejected registration response", async () => {
    authMocks.signUpEmail
      .mockImplementationOnce(async (_credentials, callbacks) =>
        callbacks.onError({ error: { message: "Email is already registered", statusText: "Conflict" } }),
      )
      .mockImplementationOnce(async (_credentials, callbacks) => callbacks.onSuccess({}));
    const { router, user } = await renderAt("/register");

    await fillRegistrationForm(user);
    const signUpButton = screen.getByRole("button", { name: "Sign Up" });
    await user.click(signUpButton);

    expect(await screen.findByRole("alert")).toHaveTextContent("Email is already registered");
    expect(authMocks.signUpEmail).toHaveBeenNthCalledWith(1, expectedSignUpPayload, expect.any(Object));
    await user.click(signUpButton);
    await waitFor(() => expect(router.state.location.pathname).toBe("/home"));
    expect(authMocks.signUpEmail).toHaveBeenCalledTimes(2);
  });

  it("reports a missing username inline and accepts a corrected handle without expanding profile details", async () => {
    const { user } = renderAt("/register");
    await fillRegistrationForm(user);
    const input = screen.getByLabelText("Username");
    const submit = screen.getByRole("button", { name: "Sign Up" });
    await user.clear(input);
    await user.type(input, "   ");
    await user.click(submit);
    expect(await screen.findByText("Username must be at least 3 characters")).toHaveAttribute("role", "alert");
    expect(input).toHaveAccessibleDescription(/Username must be at least 3 characters/);
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("button", { name: /add profile details/i })).toHaveAttribute("aria-expanded", "false");
    expect(authMocks.signUpEmail).not.toHaveBeenCalled();
    await user.clear(input);
    await user.type(input, "  New_name  ");
    await user.click(submit);
    await waitFor(() => expect(authMocks.signUpEmail).toHaveBeenCalledWith(
      { ...expectedSignUpPayload, username: "new_name" }, expect.any(Object),
    ));
  });

  it("associates a server-side username conflict with the field and allows a different handle", async () => {
    authMocks.signUpEmail.mockImplementationOnce(async (_credentials, callbacks) =>
      callbacks.onError({ error: { code: "USERNAME_TAKEN", message: "error.usernameTaken" } }),
    );
    const { user } = renderAt("/register");
    await fillRegistrationForm(user);
    const input = screen.getByLabelText("Username");
    const submit = screen.getByRole("button", { name: "Sign Up" });
    await user.click(submit);
    expect(await screen.findByText("That username is already taken")).toHaveAttribute("role", "alert");
    expect(input).toHaveAccessibleDescription(/That username is already taken/);
    expect(input).toHaveFocus();
    await user.clear(input);
    await user.type(input, "new_name");
    expect(screen.queryByText("That username is already taken")).not.toBeInTheDocument();
    await user.click(submit);
    await waitFor(() => expect(authMocks.signUpEmail).toHaveBeenNthCalledWith(
      2, { ...expectedSignUpPayload, username: "new_name" }, expect.any(Object),
    ));
  });

  it("announces loading while an auth page is loading", async () => {
    authMocks.useSession.mockReturnValue({ data: null, isPending: true });
    renderAt("/login");

    expect(await screen.findByRole("status")).toHaveTextContent(/loading/i);
  });

  it("keyboard submission signs in and navigates to /home", async () => {
    authMocks.signInEmail.mockImplementation(async (_credentials, callbacks) => {
      callbacks.onSuccess({});
    });
    const { router, user } = await renderAt("/login");

    await user.type(await screen.findByLabelText("Email"), "person@example.test");
    await user.type(await screen.findByLabelText("Password"), "correct-horse-battery");
    await user.keyboard("{Enter}");

    await waitFor(() => expect(router.state.location.pathname).toBe("/home"));
  });

  it("disables login submission while the request is pending", async () => {
    let rejectSignIn!: () => void;
    authMocks.signInEmail.mockImplementation((_credentials, callbacks) =>
      new Promise<void>((resolve) => {
        rejectSignIn = () => {
          callbacks.onError({ error: { message: "Invalid email or password", statusText: "Unauthorized" } });
          resolve();
        };
      }),
    );
    const { user } = await renderAt("/login");

    await user.type(await screen.findByLabelText("Email"), "person@example.test");
    await user.type(await screen.findByLabelText("Password"), "correct-horse-battery");
    await user.keyboard("{Enter}");

    const pendingButton = await screen.findByRole("button", { name: "Signing in..." });
    expect(pendingButton).toBeDisabled();

    rejectSignIn();
    expect(await screen.findByText("Email or password is incorrect")).toBeInTheDocument();
    expect(within(screen.getByRole("main")).getByRole("button", { name: "Sign In" })).toBeEnabled();
  });

  it("returns to the requested protected profile after sign-in", async () => {
    authMocks.getSession
      .mockResolvedValueOnce({ data: null })
      .mockResolvedValueOnce({
        data: {
          user: { id: "user-1", name: "Alex Example", username: "alex_example", email: "person@example.test" },
          session: { id: "session-1", userId: "user-1" },
        },
      });
    authMocks.signInEmail.mockImplementation(async (_credentials, callbacks) => {
      callbacks.onSuccess({});
    });
    const { router, user } = await renderAt("/profile/user-1");

    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    await user.type(await screen.findByLabelText("Email"), "person@example.test");
    await user.type(screen.getByLabelText("Password"), "correct-horse-battery");
    await user.click(within(screen.getByRole("main")).getByRole("button", { name: "Sign In" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/profile/user-1"));
    expect(await screen.findByRole("heading", { name: "Profile" })).toBeInTheDocument();
  });

  it("preserves the protected destination through registration", async () => {
    authMocks.getSession
      .mockResolvedValueOnce({ data: null })
      .mockResolvedValueOnce({
        data: {
          user: { id: "user-1", name: "Alex Example", username: "alex_example", email: "person@example.test" },
          session: { id: "session-1", userId: "user-1" },
        },
      });
    authMocks.signUpEmail.mockImplementation(async (_credentials, callbacks) => {
      callbacks.onSuccess({});
    });
    const { router, user } = await renderAt("/profile");

    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    await user.click(await screen.findByRole("link", { name: "Sign up" }));
    await fillRegistrationForm(user);
    await user.click(screen.getByRole("button", { name: "Sign Up" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/profile/user-1"));
    expect(await screen.findByRole("heading", { name: "Profile" })).toBeInTheDocument();
  });

  it("does not navigate to an external return destination", async () => {
    authMocks.signInEmail.mockImplementation(async (_credentials, callbacks) => {
      callbacks.onSuccess({});
    });
    const { router, user } = await renderAt("/login?returnTo=https%3A%2F%2Fexample.invalid");

    await user.type(await screen.findByLabelText("Email"), "person@example.test");
    await user.type(screen.getByLabelText("Password"), "correct-horse-battery");
    await user.click(within(screen.getByRole("main")).getByRole("button", { name: "Sign In" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/home"));
  });

  it.each([true, false])("keeps invitation tokens out of URLs and accepts only after opt-in: %s", async (optIn) => {
    const token = "a".repeat(43);
    const accept = vi.fn();
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      expect(url.href).not.toContain(token);
      const responses = url.pathname.split("/").pop()!.split(",").map((name) => {
        if (name === "beta.community.preview") {
          expect(init?.method).toBe("POST");
          return { result: { data: { aurora: true, expiresAt: "2030-01-01T00:00:00Z" } } };
        }
        if (name === "beta.community.accept") {
          accept(init?.body);
          return { result: { data: { accepted: true } } };
        }
        return { result: { data: null } };
      });
      return Response.json(responses);
    });
    try {
      authMocks.signUpEmail.mockImplementation(async (_credentials, callbacks) => {
        await callbacks.onSuccess({ data: { user: { id: "just-created" } } });
      });
      const { router, user } = renderAt("/register#join=" + token);
      const checkbox = await screen.findByRole("checkbox", { name: /accept this invitation/i });
      expect(checkbox).not.toBeChecked();
      expect(router.state.location.hash).toBe("");
      if (optIn) await user.click(checkbox);
      await fillRegistrationForm(user);
      await user.click(screen.getByRole("button", { name: "Sign Up" }));
      await waitFor(() => expect(router.state.location.pathname).toBe("/home"));
      expect(authMocks.signUpEmail).toHaveBeenCalledWith(expectedSignUpPayload, expect.any(Object));
      expect(accept).toHaveBeenCalledTimes(optIn ? 1 : 0);
      if (optIn) expect(accept.mock.calls[0]?.[0]).toContain("just-created");
    } finally {
      fetch.mockRestore();
    }
  });

  it("successful sign-up navigates to /home", async () => {
    authMocks.signUpEmail.mockImplementation(async (_credentials, callbacks) => {
      callbacks.onSuccess({});
    });
    const { router, user } = await renderAt("/register");

    await fillRegistrationForm(user);
    await user.click(screen.getByRole("button", { name: "Sign Up" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/home"));
  });

  it("sign-up succeeds with only the required fields", async () => {
    authMocks.signUpEmail.mockImplementation(async (_credentials, callbacks) => {
      callbacks.onSuccess({});
    });
    const { router, user } = await renderAt("/register");

    await fillRegistrationForm(user);
    await user.click(screen.getByRole("button", { name: "Sign Up" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/home"));
    expect(authMocks.signUpEmail).toHaveBeenCalledWith(
      expectedSignUpPayload,
      expect.any(Object),
    );
  });

  it("sign-up distinguishes a business account from the personal default", async () => {
    authMocks.signUpEmail.mockImplementation(async (_credentials, callbacks) => callbacks.onSuccess({}));
    const { user } = await renderAt("/register");
    await fillRegistrationForm(user);
    expect(screen.getByRole("radio", { name: "Personal" })).toBeChecked();
    await user.click(screen.getByRole("radio", { name: "Business" }));
    expect(screen.getByLabelText("Company name")).toHaveValue("Alex Example");
    await user.click(screen.getByRole("button", { name: "Sign Up" }));
    await waitFor(() => expect(authMocks.signUpEmail).toHaveBeenCalledWith(
      { ...expectedSignUpPayload, isBusiness: true },
      expect.any(Object),
    ));
  });

  it("sign-up includes optional profile fields when filled in", async () => {
    authMocks.signUpEmail.mockImplementation(async (_credentials, callbacks) => {
      callbacks.onSuccess({});
    });
    const { router, user } = await renderAt("/register");

    await fillRegistrationForm(user);
    await fillOptionalProfileFields(user);
    await user.click(screen.getByRole("button", { name: "Sign Up" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/home"));
    expect(authMocks.signUpEmail).toHaveBeenCalledWith(
      expectedOptionalSignUpPayload,
      expect.any(Object),
    );
  });

  it("validates username, optional date of birth, and password mismatch", async () => {
    const { user } = await renderAt("/register");

    await user.type(await screen.findByLabelText("Name"), "Alex Example");
    await openOptionalProfileDetails(user);
    await user.type(screen.getByLabelText("Username"), "a!");
    const dateOfBirthField = screen.getByLabelText(/Date of birth \(optional\)/);
    dateOfBirthField.removeAttribute("max");
    fireEvent.change(dateOfBirthField, { target: { value: "2999-01-01" } });
    await user.type(screen.getByLabelText("Email"), "person@example.test");
    await user.type(screen.getByLabelText("Password"), "correct-horse-battery");
    await user.type(screen.getByLabelText("Confirm password"), "different-horse-battery");
    await user.click(screen.getByRole("button", { name: "Sign Up" }));

    expect(await screen.findByText(/Username must be at least 3 characters/)).toBeInTheDocument();
    expect(screen.getByLabelText("Username")).toHaveAccessibleDescription(
      /Username must be at least 3 characters Use letters, numbers, or underscores only/,
    );
    expect(screen.getByText(/Date of birth cannot be in the future/)).toBeInTheDocument();
    expect(screen.getByText(/Passwords do not match/)).toBeInTheDocument();
    expect(screen.getByLabelText("Confirm password")).toHaveAccessibleDescription(
      "Passwords do not match",
    );
    expect(authMocks.signUpEmail).not.toHaveBeenCalled();
  });

  it("rejects a filled-in date of birth under 13 years ago", async () => {
    const { user } = await renderAt("/register");

    await fillRegistrationForm(user);
    await openOptionalProfileDetails(user);
    const recentBirthYear = new Date().getFullYear() - 10;
    fireEvent.change(screen.getByLabelText(/Date of birth \(optional\)/), {
      target: { value: `${recentBirthYear}-01-01` },
    });
    await user.click(screen.getByRole("button", { name: "Sign Up" }));

    expect(await screen.findByText("You must be at least 13 years old")).toBeInTheDocument();
    expect(authMocks.signUpEmail).not.toHaveBeenCalled();
  });

  it("rejects filled-in invalid phone and website without an auth request", async () => {
    const { user } = await renderAt("/register");

    await fillRegistrationForm(user);
    await fillOptionalProfileFields(user);
    fireEvent.change(screen.getByLabelText(/Phone number \(optional\)/), { target: { value: "call-me" } });
    fireEvent.change(screen.getByLabelText(/Website \(optional\)/), { target: { value: "not a url" } });
    await user.click(screen.getByRole("button", { name: "Sign Up" }));

    expect(await screen.findByText("Enter a valid phone number")).toBeInTheDocument();
    expect(screen.getByText(/valid website URL/)).toBeInTheDocument();
    expect(authMocks.signUpEmail).not.toHaveBeenCalled();
  });
});
