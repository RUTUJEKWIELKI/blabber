import { cn } from "@blabber/ui/lib/utils";

import { getAvatarToken, getProfileInitials } from "@/lib/user";

type AvatarSize = "sm" | "md" | "lg";

const avatarTokenClasses = [
  "bg-[var(--avatar-1)]",
  "bg-[var(--avatar-2)]",
  "bg-[var(--avatar-3)]",
  "bg-[var(--avatar-4)]",
  "bg-[var(--avatar-5)]",
  "bg-[var(--avatar-6)]",
] as const;

const sizeClasses: Record<AvatarSize, string> = {
  sm: "size-9 text-xs",
  md: "size-11 text-sm",
  lg: "size-16 text-xl",
};

export function UserAvatar({
  name,
  image,
  size = "md",
  className,
  label,
}: {
  name: string;
  image?: string | null;
  size?: AvatarSize;
  className?: string;
  label?: string;
}) {
  return (
    <span
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden rounded-full font-semibold select-none text-[var(--avatar-foreground)]",
        !image && avatarTokenClasses[getAvatarToken(name) - 1],
        sizeClasses[size],
        className,
      )}
    >
      {image ? (
        <img src={image} alt="" className="size-full object-cover" loading="lazy" decoding="async" />
      ) : (
        getProfileInitials(name)
      )}
    </span>
  );
}
