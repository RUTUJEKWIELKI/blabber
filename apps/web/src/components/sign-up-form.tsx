import { AccountKind } from "@/components/account-kind";
import { useCommunityJoin } from "@/components/community-join";
import { Button } from "@blabber/ui/components/button";
import { Select } from "@blabber/ui/components/select";
import { Input } from "@blabber/ui/components/input";
import { Label } from "@blabber/ui/components/label";
import { Textarea } from "@blabber/ui/components/textarea";
import { cn } from "@blabber/ui/lib/utils";
import { useForm } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowRight,
  AtSign,
  CalendarDays,
  ChevronDown,
  CircleAlert,
  Eye,
  EyeOff,
  Globe,
  Link2,
  Lock,
  Mail,
  MapPin,
  Phone,
  ShieldCheck,
  SlidersHorizontal,
  Ticket,
  User,
} from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import z from "zod";

import { isReservedUsername } from "@blabber/auth/username";
import { authClient } from "@/lib/auth-client";
import { getAuthDestination } from "@/lib/auth-destination";
import { inviteStateKey } from "@/lib/beta7";
import { isHttpUrl } from "@/lib/safe-url";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

import Loader from "./loader";

const GENDERS = ["Female", "Male", "Non-binary", "Other", "Prefer not to say"] as const;
const GENDER_LABEL_KEYS: Record<(typeof GENDERS)[number], MessageKey> = {
  Female: "auth.genderFemale",
  Male: "auth.genderMale",
  "Non-binary": "auth.genderNonBinary",
  Other: "auth.genderOther",
  "Prefer not to say": "auth.genderPreferNot",
};

function dateInputValue(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

const TODAY = dateInputValue(new Date());
const OLDEST_DATE = dateInputValue(new Date(new Date().getFullYear() - 120, 0, 1));

function isAtLeast13YearsOld(value: string) {
  const birthDate = new Date(`${value}T12:00:00.000Z`);
  const now = new Date();
  const thirteenthBirthday = new Date(
    Date.UTC(birthDate.getUTCFullYear() + 13, birthDate.getUTCMonth(), birthDate.getUTCDate()),
  );
  return thirteenthBirthday <= now;
}

// Optional fields may be left empty; when filled in they must be valid.
const optionalTrimmed = (max: number, tooLongMessage: string) =>
  z
    .string()
    .trim()
    .max(max, tooLongMessage)
    .transform((value) => value || undefined);

const birthDateSchema = z
  .string()
  .refine((value) => value === "" || !Number.isNaN(Date.parse(value)), "validation.dobValid")
  .refine((value) => value === "" || value <= TODAY, "validation.dobFuture")
  .refine((value) => value === "" || isAtLeast13YearsOld(value), "validation.age13");

const signUpSchema = z
  .object({
    name: z.string().trim().min(2, "validation.nameMin").max(50, "validation.nameLong"),
    email: z.email("validation.email"),
    password: z.string().min(12, "validation.passwordMin"),
    confirmPassword: z.string().min(1, "validation.confirmPassword"),
    username: z.string().trim()
      .min(3, "validation.usernameMin")
      .max(20, "validation.usernameMax")
      .regex(/^[a-zA-Z0-9_]*$/, "validation.usernameChars")
      .refine((value) => !isReservedUsername(value), "error.usernameReserved"),
    // Optional profile details may be omitted.
    dateOfBirth: birthDateSchema,
    gender: z
      .string()
      .refine(
        (value) => value === "" || (GENDERS as readonly string[]).includes(value),
        "validation.gender",
      ),
    phoneNumber: z
      .string()
      .trim()
      .refine(
        (value) => value === "" || /^\+?[0-9\s\-()]{7,20}$/.test(value),
        "validation.phone",
      )
      .transform((value) => value || undefined),
    country: optionalTrimmed(60, "validation.countryLong"),
    city: optionalTrimmed(60, "validation.cityLong"),
    website: z
      .string()
      .trim()
      .refine(
        (value) => value === "" || (isHttpUrl(value) && value.length <= 200),
        "validation.website",
      )
      .transform((value) => value || undefined),
    bio: optionalTrimmed(160, "validation.bioMax"),
  })
  .refine((value) => value.password === value.confirmPassword, {
    message: "validation.passwordsMatch",
    path: ["confirmPassword"],
  });

type FormValues = z.infer<typeof signUpSchema>;
type FieldName = keyof FormValues;

const optionalLabel = (label: string, optional: string) => (
  <>
    {label}{" "}
    <span className="font-normal text-muted-foreground">{optional}</span>
  </>
);

const inputIconClass =
  "pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground";

const STRENGTH_LABELS = ["auth.strengthTooShort", "auth.strengthWeak", "auth.strengthFair", "auth.strengthGood", "auth.strengthStrong"] as const;

function passwordStrength(password: string): number {
  if (password.length < 12) return 0;
  let score = 1;
  if (password.length >= 16) score += 1;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score += 1;
  if (/\d/.test(password) && /[^A-Za-z0-9]/.test(password)) score += 1;
  return Math.min(score, 4);
}

export default function SignUpForm({
  returnTo,
  inviteCode,
}: {
  returnTo?: string;
  inviteCode?: string;
}) {
  const { t, tMessage, formatNumber } = useI18n();
  const navigate = useNavigate();
  const invitation = useCommunityJoin();
  const { isPending } = authClient.useSession();
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  // Closed beta (Etap Beta 7): invite field shows when the server is
  // invite-only or a code arrived via /register?invite=...
  const [invite, setInvite] = useState(inviteCode ?? "");
  const betaConfig = useQuery(trpc.beta.config.queryOptions());
  const inviteOnly = betaConfig.data?.inviteOnly === true;
  const inviteShape = /^BETA-[A-Z2-9]{5}-[A-Z2-9]{5}$/.test(invite.trim().toUpperCase());
  const inviteCheck = useQuery({
    ...trpc.beta.validateInvite.queryOptions({ code: invite.trim().toUpperCase() }),
    enabled: inviteShape,
  });
  // The form is noValidate, so `required` on the invite input does not
  // stop submission: gate the submit button explicitly whenever
  // invite-only registration has no
  // verified code yet (otherwise the server rejects with a generic
  // error after the user filled the whole form).
  const inviteBlocked =
    (inviteOnly && (!inviteShape || inviteCheck.isPending || inviteCheck.data?.valid !== true)) ||
    (Boolean(inviteCode) && invite.trim() !== "" && inviteShape && inviteCheck.data?.valid === false);
  const usernameInput = useRef<HTMLInputElement>(null);
  const [usernameError, setUsernameError] = useState<MessageKey | null>(null);
  const [business, setBusiness] = useState(false);
  const [showOptional, setShowOptional] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const defaultValues = {
    name: "",
    email: "",
    password: "",
    confirmPassword: "",
    username: "",
    dateOfBirth: "",
    gender: "",
    phoneNumber: "",
    country: "",
    city: "",
    website: "",
    bio: "",
  } as FormValues;

  const form = useForm({
    defaultValues,
    onSubmit: async ({ value }) => {
      setErrorMessage(null);
      setUsernameError(null);
      const username = value.username.trim().toLowerCase();
      const phoneNumber = value.phoneNumber?.trim();
      const country = value.country?.trim();
      const city = value.city?.trim();
      const website = value.website?.trim();
      const bio = value.bio?.trim();
      try {
        await authClient.signUp.email(
          {
            email: value.email.trim(),
            password: value.password,
            name: value.name.trim(),
            isBusiness: business,
            username,
            ...(value.dateOfBirth
              ? { dateOfBirth: new Date(`${value.dateOfBirth}T12:00:00.000Z`) }
              : {}),
            ...(value.gender ? { gender: value.gender } : {}),
            ...(phoneNumber ? { phoneNumber } : {}),
            ...(country ? { country } : {}),
            ...(city ? { city } : {}),
            ...(website ? { website } : {}),
            ...(bio ? { bio } : {}),
            // Stripped + validated server-side before Better Auth sees it.
            ...(invite.trim()
              ? { betaInviteCode: invite.trim().toUpperCase() }
              : {}),
          } as Parameters<typeof authClient.signUp.email>[0],
          {
            onSuccess: async ({ data }) => {
              await invitation.finish(data?.user?.id);
              navigate({ href: getAuthDestination(returnTo) });
              toast.success(t("auth.accountCreated"));
            },
            onError: (error) => {
              if (error.error.code === "USERNAME_TAKEN" || error.error.message === "error.usernameTaken" ||
                  error.error.code === "USERNAME_RESERVED" || error.error.message === "error.usernameReserved") {
                const input = usernameInput.current;
                if (input?.value.trim().toLowerCase() === username) {
                  setUsernameError(error.error.code === "USERNAME_RESERVED" ||
                    error.error.message === "error.usernameReserved"
                    ? "error.usernameReserved" : "error.usernameTaken");
                  input.focus();
                }
                return;
              }
              setErrorMessage(
                error.error.message?.includes("BETA_INVITE_REQUIRED")
                  ? "beta7.inviteRequired"
                  : error.error.message || "auth.signUpFailed",
              );
            },
          },
        );
      } catch {
        setErrorMessage("auth.signUpConnection");
      }
    },
    validators: {
      onSubmit: signUpSchema,
    },
  });

  if (isPending) {
    return <Loader />;
  }

  const renderTextField = (
    name: FieldName,
    label: React.ReactNode,
    options: {
      type?: string;
      autoComplete?: string;
      placeholder?: string;
      hint?: string;
      min?: string;
      max?: string;
      maxLength?: number;
      inputMode?: "tel" | "url" | "email";
      icon?: React.ReactNode;
    } = {},
  ) => (
    <form.Field name={name}>
      {(field) => {
        const serverError = name === "username" ? usernameError : null;
        const hasErrors = field.state.meta.errors.length > 0 || Boolean(serverError);
        const hintId = options.hint ? `${field.name}-hint` : undefined;
        const errorId = hasErrors ? `${field.name}-error` : undefined;
        const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
        const isPasswordField = options.type === "password";
        const isVisible =
          name === "password" ? showPassword : name === "confirmPassword" ? showConfirmPassword : false;
        const toggleVisibility = () => {
          if (name === "password") setShowPassword((visible) => !visible);
          else setShowConfirmPassword((visible) => !visible);
        };
        const strength =
          name === "password" ? passwordStrength(String(field.state.value ?? "")) : 0;
        return (
          <div className="space-y-2">
            <Label htmlFor={field.name}>{label}</Label>
            <div className="relative">
              {options.icon}
              <Input
                ref={name === "username" ? usernameInput : undefined}
                id={field.name}
                name={field.name}
                type={isPasswordField ? (isVisible ? "text" : "password") : options.type}
                autoComplete={options.autoComplete}
                placeholder={options.placeholder}
                min={options.min}
                max={options.max}
                maxLength={options.maxLength}
                inputMode={options.inputMode}
                required={["name", "username", "email", "password", "confirmPassword"].includes(name)}
                autoCapitalize={name === "username" ? "none" : undefined}
                spellCheck={name === "username" ? false : undefined}
                className={cn(
                  "min-h-11 rounded-xl text-base",
                  options.icon && "pl-11",
                  isPasswordField && "pr-12",
                )}
                aria-invalid={hasErrors}
                aria-describedby={describedBy}
                value={field.state.value ?? ""}
                onBlur={field.handleBlur}
                onChange={(e) => {
                  if (serverError) setUsernameError(null);
                  field.handleChange(e.target.value);
                }}
              />
              {isPasswordField && (
                <button
                  type="button"
                  aria-label={isVisible ? t("common.hidePassword") : t("common.showPassword")}
                  aria-pressed={isVisible}
                  onClick={toggleVisibility}
                  className="absolute right-0 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {isVisible ? (
                    <EyeOff className="size-4" aria-hidden="true" />
                  ) : (
                    <Eye className="size-4" aria-hidden="true" />
                  )}
                </button>
              )}
            </div>
            {options.hint && (
              <p id={hintId} className="text-sm text-muted-foreground">
                {options.hint}
              </p>
            )}
            {name === "password" && String(field.state.value ?? "").length > 0 && (
              <div className="space-y-1.5 pt-0.5">
                <div
                  className="flex gap-1.5"
                  role="img"
                  aria-label={t("auth.passwordStrengthLabel", { level: t(STRENGTH_LABELS[strength]!) })}
                >
                  {[0, 1, 2, 3].map((index) => (
                    <span
                      key={index}
                      aria-hidden="true"
                      className={cn(
                        "h-1.5 flex-1 rounded-full transition-colors",
                        index < strength
                          ? strength <= 1
                            ? "bg-destructive"
                            : "bg-primary"
                          : "bg-border",
                      )}
                    />
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">
                  {t("auth.passwordStrength")}{" "}
                  <span className="font-medium text-foreground">{t(STRENGTH_LABELS[strength]!)}</span>
                </p>
              </div>
            )}
            {hasErrors && (
              <p id={errorId} className="text-sm text-destructive" role="alert">
                {serverError ? t(serverError) : field.state.meta.errors.map((error) => tMessage(error?.message)).join(" ")}
              </p>
            )}
          </div>
        );
      }}
    </form.Field>
  );

  return (
    <div className="w-full">
      <div className="mb-7">
        <h1 className="text-[26px] font-semibold leading-8 tracking-[-0.01em]">
          {t("auth.createTitle")}<span aria-hidden="true" className="text-primary-text">.</span>
        </h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          {t("auth.createBody")}
        </p>
      </div>

      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (inviteBlocked) return;
          // Errors inside the collapsed optional section would otherwise
          // fail silently: the fields are unmounted, so nothing shows
          // and the submit button just stops working.
          const parsed = signUpSchema.safeParse(form.state.values);
          if (!parsed.success) {
            const optionalFields = ["dateOfBirth", "gender", "phoneNumber", "country", "city", "website", "bio"];
            if (parsed.error.issues.some((issue) => optionalFields.includes(String(issue.path[0])))) {
              setShowOptional(true);
            }
          }
          form.handleSubmit();
        }}
        className="space-y-5"
      >
        {invitation.card}
        <AccountKind business={business} onChange={setBusiness} />
        {renderTextField("name", t(business ? "kind.name" : "common.name"), {
          autoComplete: business ? "organization" : "name",
          placeholder: business ? t("kind.name") : t("auth.namePlaceholder"),
          icon: (
            <span className={inputIconClass}>
              <User className="size-4" aria-hidden="true" />
            </span>
          ),
        })}

        {renderTextField("username", t("common.username"), {
          autoComplete: "username",
          placeholder: t("auth.usernamePlaceholder"),
          hint: t("auth.usernameHint"),
          maxLength: 20,
          icon: (
            <span className={inputIconClass}>
              <AtSign className="size-4" aria-hidden="true" />
            </span>
          ),
        })}

        {business && renderTextField("website", optionalLabel(t("kind.site"), t("common.optional")), {
          type: "url", autoComplete: "url", inputMode: "url", placeholder: "https://example.com",
        })}

        {renderTextField("email", t("common.email"), {
          type: "email",
          autoComplete: "email",
          inputMode: "email",
          placeholder: "you@example.com",
          icon: (
            <span className={inputIconClass}>
              <Mail className="size-4" aria-hidden="true" />
            </span>
          ),
        })}

        {inviteOnly || inviteCode ? (
          <div className="space-y-2">
            <Label htmlFor="betaInviteCode">{t("beta7.inviteLabel")}</Label>
            <div className="relative">
              <span className={inputIconClass}>
                <Ticket className="size-4" aria-hidden="true" />
              </span>
              <Input
                id="betaInviteCode"
                name="betaInviteCode"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                required={inviteOnly}
                placeholder="BETA-XXXXX-XXXXX"
                className="min-h-11 pl-11 font-mono text-base uppercase"
                aria-describedby="betaInviteCode-hint"
                value={invite}
                onChange={(e) => setInvite(e.target.value)}
              />
            </div>
            <p id="betaInviteCode-hint" className="text-sm text-muted-foreground">
              {t("beta7.inviteHint")}
            </p>
            {inviteShape ? (
              <p
                role="status"
                className={
                  inviteCheck.data?.valid
                    ? "text-sm font-medium text-primary-text"
                    : "text-sm text-destructive"
                }
              >
                {inviteCheck.isPending
                  ? t("beta7.inviteChecking")
                  : inviteCheck.data
                    ? t(inviteStateKey(inviteCheck.data.state))
                    : null}
              </p>
            ) : null}
          </div>
        ) : null}

        <div className="grid gap-5 @lg/auth:grid-cols-2">
          {renderTextField("password", t("common.password"), {
            type: "password",
            autoComplete: "new-password",
            hint: t("auth.passwordHint"),
            icon: (
              <span className={inputIconClass}>
                <Lock className="size-4" aria-hidden="true" />
              </span>
            ),
          })}
          {renderTextField("confirmPassword", t("auth.confirmPassword"), {
            type: "password",
            autoComplete: "new-password",
            icon: (
              <span className={inputIconClass}>
                <ShieldCheck className="size-4" aria-hidden="true" />
              </span>
            ),
          })}
        </div>

        <button
          type="button"
          aria-expanded={showOptional}
          onClick={() => setShowOptional((open) => !open)}
          className="flex min-h-12 w-full items-center justify-between gap-3 rounded-xl border border-dashed border-control-border bg-muted/50 px-4 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <span className="flex min-h-11 items-center gap-2">
            <SlidersHorizontal className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            {showOptional ? t("auth.hideProfileDetails") : t("auth.addProfileDetails")}
          </span>
          <ChevronDown
            className={cn("size-4 shrink-0 transition-transform", showOptional && "rotate-180")}
            aria-hidden="true"
          />
        </button>

        {showOptional && (
          <div className="animate-in fade-in-0 slide-in-from-top-2 space-y-5 duration-200">
            {renderTextField("dateOfBirth", optionalLabel(t("common.dateOfBirth"), t("common.optional")), {
              type: "date",
              autoComplete: "bday",
              min: OLDEST_DATE,
              max: TODAY,
              icon: (
                <span className={inputIconClass}>
                  <CalendarDays className="size-4" aria-hidden="true" />
                </span>
              ),
            })}

            <div className="grid gap-5 @lg/auth:grid-cols-2">
              <form.Field name="gender">
                {(field) => {
                  const hasErrors = field.state.meta.errors.length > 0;
                  return (
                    <div className="space-y-2">
                      <Label htmlFor={field.name}>{optionalLabel(t("common.gender"), t("common.optional"))}</Label>
                      <div className="relative">
                        <Select
                          id={field.name}
                          name={field.name}
                          className="min-h-11 w-full rounded-xl border border-border bg-card px-3 py-2 text-base outline-none transition-colors focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15 focus-visible:outline-none disabled:cursor-not-allowed disabled:bg-muted aria-invalid:border-destructive"
                          aria-invalid={hasErrors}
                          aria-describedby={hasErrors ? `${field.name}-error` : undefined}
                          value={field.state.value ?? ""}
                          onBlur={field.handleBlur}
                          onChange={(e) =>
                            field.handleChange(e.target.value as FormValues["gender"])
                          }
                        >
                          <option value="">{t("auth.selectGender")}</option>
                          {GENDERS.map((gender) => (
                            <option key={gender} value={gender}>
                              {t(GENDER_LABEL_KEYS[gender])}
                            </option>
                          ))}
                        </Select>
                      </div>
                      {hasErrors && (
                        <p id={`${field.name}-error`} className="text-sm text-destructive" role="alert">
                          {field.state.meta.errors.map((error) => tMessage(error?.message)).join(" ")}
                        </p>
                      )}
                    </div>
                  );
                }}
              </form.Field>
              {renderTextField("phoneNumber", optionalLabel(t("common.phoneNumber"), t("common.optional")), {
                type: "tel",
                autoComplete: "tel",
                inputMode: "tel",
                placeholder: "+48 123 456 789",
                icon: (
                  <span className={inputIconClass}>
                    <Phone className="size-4" aria-hidden="true" />
                  </span>
                ),
              })}
            </div>

            <div className="grid gap-5 @lg/auth:grid-cols-2">
              {renderTextField("country", optionalLabel(t("common.country"), t("common.optional")), {
                autoComplete: "country-name",
                placeholder: t("auth.countryPlaceholder"),
                maxLength: 60,
                icon: (
                  <span className={inputIconClass}>
                    <Globe className="size-4" aria-hidden="true" />
                  </span>
                ),
              })}
              {renderTextField("city", optionalLabel(t("common.city"), t("common.optional")), {
                autoComplete: "address-level2",
                placeholder: t("auth.cityPlaceholder"),
                maxLength: 60,
                icon: (
                  <span className={inputIconClass}>
                    <MapPin className="size-4" aria-hidden="true" />
                  </span>
                ),
              })}
            </div>

            {!business && renderTextField("website", optionalLabel(t("common.website"), t("common.optional")), {
              type: "url",
              autoComplete: "url",
              inputMode: "url",
              placeholder: "https://example.com",
              icon: (
                <span className={inputIconClass}>
                  <Link2 className="size-4" aria-hidden="true" />
                </span>
              ),
            })}

            <form.Field name="bio">
              {(field) => {
                const hasErrors = field.state.meta.errors.length > 0;
                return (
                  <div className="space-y-2">
                    <Label htmlFor={field.name}>{optionalLabel(t("common.bio"), t("common.optional"))}</Label>
                    <Textarea
                      id={field.name}
                      name={field.name}
                      className="min-h-24 px-3 py-2 text-base"
                      placeholder={t("auth.bioPlaceholder")}
                      maxLength={160}
                      aria-invalid={hasErrors}
                      aria-describedby={
                        hasErrors ? `${field.name}-error` : `${field.name}-hint`
                      }
                      value={field.state.value ?? ""}
                      onBlur={field.handleBlur}
                      onChange={(e) => field.handleChange(e.target.value)}
                    />
                    <div className="flex items-center justify-between gap-3">
                      <p id={`${field.name}-hint`} className="text-sm text-muted-foreground">
                        {t("auth.bioHint")}
                      </p>
                      <p className="shrink-0 text-xs tabular-nums text-muted-foreground" aria-hidden="true">
                        {formatNumber(String(field.state.value ?? "").length)}/{formatNumber(160)}
                      </p>
                    </div>
                    {hasErrors && (
                      <p id={`${field.name}-error`} className="text-sm text-destructive" role="alert">
                        {field.state.meta.errors.map((error) => tMessage(error?.message)).join(" ")}
                      </p>
                    )}
                  </div>
                );
              }}
            </form.Field>
          </div>
        )}

        <form.Subscribe
          selector={(state) => ({ canSubmit: state.canSubmit, isSubmitting: state.isSubmitting })}
        >
          {({ canSubmit, isSubmitting }) => (
            <Button
              type="submit"
              size="lg"
              className="min-h-12 w-full text-[15px] font-semibold rounded-full"
              disabled={!canSubmit || isSubmitting || inviteBlocked}
            >
              {isSubmitting ? (
                t("auth.creatingAccount")
              ) : (
                <>
                  {t("auth.signUpButton")}
                  <ArrowRight className="size-4" aria-hidden="true" />
                </>
              )}
            </Button>
          )}
        </form.Subscribe>
      </form>

      {errorMessage && (
        <div
          className="mt-5 flex gap-3 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
          role="alert"
        >
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <p>{tMessage(errorMessage)}</p>
        </div>
      )}

      <div className="mt-7 border-t border-border pt-5 text-center">
        <p className="text-sm text-muted-foreground">
          {t("auth.haveAccount")}{" "}
          <Link
            to="/login"
            search={{ returnTo }}
            className="inline-flex min-h-11 items-center rounded-xl px-1 font-semibold text-primary-text underline-offset-4 transition-colors hover:bg-muted hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t("auth.signInLink")}
          </Link>
        </p>
      </div>
    </div>
  );
}
