import { Button } from "@blabber/ui/components/button";
import { Input } from "@blabber/ui/components/input";
import { Label } from "@blabber/ui/components/label";
import { Textarea } from "@blabber/ui/components/textarea";
import { useForm } from "@tanstack/react-form";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { CircleAlert } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import z from "zod";

import SocialAppShell from "@/components/social-app-shell";
import { AccountSection, AppearanceSection, AuthorStatsSection, ProfileExtrasSection, SafetySection } from "@/components/settings-sections";
import { authClient } from "@/lib/auth-client";
import { getFeedDensity, setFeedDensity, type FeedDensity } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/settings")({
  component: SettingsPage,
  head: () => ({ meta: [{ title: "Edit profile | Incommon" }] }),
});

const GENDERS = ["Female", "Male", "Non-binary", "Other", "Prefer not to say"] as const;

function toDateInputValue(value: string | Date | null | undefined) {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 10);
}

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use at most ${max} characters`)
    .transform((value) => value || null);

const settingsSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(50, "Name is too long"),
  username: z
    .string()
    .trim()
    .refine((value) => value === "" || value.length >= 3, "Username must be at least 3 characters")
    .refine((value) => value === "" || value.length <= 20, "Username must be at most 20 characters")
    .refine(
      (value) => value === "" || /^[a-zA-Z0-9_]+$/.test(value),
      "Use letters, numbers, or underscores only",
    )
    .transform((value) => (value ? value.toLowerCase() : null)),
  bio: optionalText(160),
  website: z
    .string()
    .trim()
    .refine(
      (value) => value === "" || (z.url().safeParse(value).success && value.length <= 200),
      "Enter a valid website URL, starting with https://",
    )
    .transform((value) => value || null),
  country: optionalText(60),
  city: optionalText(60),
  gender: z
    .string()
    .refine(
      (value) => value === "" || (GENDERS as readonly string[]).includes(value),
      "Select your gender",
    )
    .transform((value) => value || null),
  dateOfBirth: z
    .string()
    .refine(
      (value) => value === "" || !Number.isNaN(Date.parse(value)),
      "Enter a valid date of birth",
    )
    .refine(
      (value) => value === "" || new Date(value) <= new Date(),
      "Date of birth cannot be in the future",
    ),
});

type FormValues = z.infer<typeof settingsSchema>;

function SettingsPage() {
  const navigate = useNavigate();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { session } = Route.useRouteContext();
  const user = session.data!.user;
  const [density, setDensity] = useState<FeedDensity>(() => getFeedDensity());

  const updateProfile = useMutation(
    trpc.user.updateProfile.mutationOptions({
      onSuccess: async () => {
        toast.success("Profile updated");
        await authClient.getSession();
        await queryClient.invalidateQueries();
        await router.invalidate();
        await navigate({ to: "/profile" });
      },
    }),
  );

  const form = useForm({
    defaultValues: {
      name: user.name ?? "",
      username: user.username ?? "",
      bio: user.bio ?? "",
      website: user.website ?? "",
      country: user.country ?? "",
      city: user.city ?? "",
      gender: user.gender ?? "",
      dateOfBirth: toDateInputValue(user.dateOfBirth),
    } as FormValues,
    validators: { onSubmit: settingsSchema },
    onSubmit: async ({ value }) => {
      try {
        await updateProfile.mutateAsync({
          name: value.name.trim(),
          username: value.username,
          bio: value.bio,
          website: value.website,
          country: value.country,
          city: value.city,
          gender: value.gender,
          dateOfBirth: value.dateOfBirth ? `${value.dateOfBirth}T12:00:00.000Z` : null,
        });
      } catch {
        // The mutation error is surfaced below the form.
      }
    },
  });

  const renderField = (
    name: keyof FormValues,
    label: string,
    options: {
      type?: string;
      placeholder?: string;
      autoComplete?: string;
      maxLength?: number;
      hint?: string;
    } = {},
  ) => (
    <form.Field name={name}>
      {(field) => {
        const hasErrors = field.state.meta.errors.length > 0;
        return (
          <div className="space-y-2">
            <Label htmlFor={`settings-${name}`}>{label}</Label>
            <Input
              id={`settings-${name}`}
              name={name}
              type={options.type}
              placeholder={options.placeholder}
              autoComplete={options.autoComplete}
              maxLength={options.maxLength}
              className="min-h-11 text-base"
              aria-invalid={hasErrors}
              aria-describedby={hasErrors ? `settings-${name}-error` : undefined}
              value={String(field.state.value ?? "")}
              onBlur={field.handleBlur}
              onChange={(event) => field.handleChange(event.target.value)}
            />
            {options.hint && (
              <p className="text-sm text-muted-foreground">{options.hint}</p>
            )}
            {hasErrors && (
              <p id={`settings-${name}-error`} className="text-sm text-destructive" role="alert">
                {field.state.meta.errors.map((error) => error?.message).join(" ")}
              </p>
            )}
          </div>
        );
      }}
    </form.Field>
  );

  return (
    <SocialAppShell activePage="profile">
      <section className="py-6 sm:py-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">Edit profile</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Update how you appear to other people.
            </p>
          </div>
          <Link
            to="/profile"
            className="inline-flex min-h-11 items-center rounded-control px-3 text-sm font-medium text-muted-foreground underline-offset-4 transition-colors hover:bg-muted hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            Back to profile
          </Link>
        </div>

        <form
          noValidate
          className="mt-6 space-y-5 rounded-panel border border-border bg-card p-5 sm:p-6"
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            void form.handleSubmit();
          }}
        >
          {renderField("name", "Name", { autoComplete: "name", placeholder: "Alex Example" })}
          {renderField("username", "Username", {
            autoComplete: "username",
            placeholder: "alex_example",
            maxLength: 20,
            hint: "3–20 characters: letters, numbers, underscores.",
          })}

          <form.Field name="bio">
            {(field) => {
              const hasErrors = field.state.meta.errors.length > 0;
              return (
                <div className="space-y-2">
                  <Label htmlFor="settings-bio">Bio</Label>
                  <Textarea
                    id="settings-bio"
                    name="bio"
                    className="min-h-24 px-3 py-2 text-base"
                    placeholder="Tell people a little about yourself"
                    maxLength={160}
                    aria-invalid={hasErrors}
                    value={String(field.state.value ?? "")}
                    onBlur={field.handleBlur}
                    onChange={(event) => field.handleChange(event.target.value)}
                  />
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-sm text-muted-foreground">Up to 160 characters.</p>
                    <p className="text-xs tabular-nums text-muted-foreground" aria-hidden="true">
                      {String(field.state.value ?? "").length}/160
                    </p>
                  </div>
                  {hasErrors && (
                    <p className="text-sm text-destructive" role="alert">
                      {field.state.meta.errors.map((error) => error?.message).join(" ")}
                    </p>
                  )}
                </div>
              );
            }}
          </form.Field>

          {renderField("website", "Website", {
            type: "url",
            autoComplete: "url",
            placeholder: "https://example.com",
          })}

          <div className="grid gap-5 sm:grid-cols-2">
            {renderField("country", "Country", {
              autoComplete: "country-name",
              placeholder: "Poland",
              maxLength: 60,
            })}
            {renderField("city", "City", {
              autoComplete: "address-level2",
              placeholder: "Warsaw",
              maxLength: 60,
            })}
          </div>

          <div className="grid gap-5 sm:grid-cols-2">
            <form.Field name="gender">
              {(field) => {
                const hasErrors = field.state.meta.errors.length > 0;
                return (
                  <div className="space-y-2">
                    <Label htmlFor="settings-gender">Gender</Label>
                    <select
                      id="settings-gender"
                      name="gender"
                      className="min-h-11 w-full rounded-[var(--radius-control)] border border-control-border bg-background px-3 py-2 text-base outline-none transition-colors focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      aria-invalid={hasErrors}
                      value={String(field.state.value ?? "")}
                      onBlur={field.handleBlur}
                      onChange={(event) => field.handleChange(event.target.value)}
                    >
                      <option value="">Prefer not to say</option>
                      {GENDERS.map((gender) => (
                        <option key={gender} value={gender}>
                          {gender}
                        </option>
                      ))}
                    </select>
                    {hasErrors && (
                      <p className="text-sm text-destructive" role="alert">
                        {field.state.meta.errors.map((error) => error?.message).join(" ")}
                      </p>
                    )}
                  </div>
                );
              }}
            </form.Field>
            {renderField("dateOfBirth", "Date of birth", { type: "date" })}
          </div>

          {updateProfile.isError && (
            <div
              className="flex gap-3 rounded-control border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
              role="alert"
            >
              <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <p>{updateProfile.error.message}</p>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 border-t border-border pt-5">
            <form.Subscribe selector={(state) => state.isSubmitting}>
              {(isSubmitting) => (
                <Button
                  type="submit"
                  className="min-h-11 px-5"
                  disabled={isSubmitting || updateProfile.isPending}
                >
                  {isSubmitting || updateProfile.isPending ? "Saving..." : "Save changes"}
                </Button>
              )}
            </form.Subscribe>
            <Button
              render={<Link to="/profile" />}
              variant="ghost"
              className="min-h-11"
              type="button"
            >
              Cancel
            </Button>
          </div>
        </form>

        <section
          aria-labelledby="appearance-title"
          className="mt-6 rounded-panel border border-border bg-card p-5 sm:p-6"
        >
          <h2 id="appearance-title" className="font-display text-xl font-semibold">
            Appearance
          </h2>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            Feed density changes how much space each post takes. It is saved on this device.
          </p>
          <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Feed density">
            {(
              [
                { value: "comfortable", label: "Comfortable" },
                { value: "compact", label: "Compact" },
              ] as const
            ).map((option) => (
              <Button
                key={option.value}
                type="button"
                variant={density === option.value ? "default" : "outline"}
                className="min-h-11"
                aria-pressed={density === option.value}
                onClick={() => {
                  setDensity(option.value);
                  setFeedDensity(option.value);
                  toast.success(`Feed density: ${option.label.toLowerCase()}`);
                }}
              >
                {option.label}
              </Button>
            ))}
          </div>
          <p className="mt-3 text-sm text-muted-foreground">
            Theme (light, dark, or system) is in the top bar.
          </p>
        </section>
        <AppearanceSection />
        <ProfileExtrasSection user={user} />
        <SafetySection />
        <AccountSection />
        <AuthorStatsSection />
      </section>
    </SocialAppShell>
  );
}
