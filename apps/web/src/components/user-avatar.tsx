import { cn } from "@blabber/ui/lib/utils";
import { useState } from "react";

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
  // A dead image URL must fall back to initials, not a broken-image
  // glyph in an empty circle. Keyed by src so a new image retries.
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const showImage = Boolean(image) && failedSrc !== image;
  return (
    <span
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden rounded-full font-semibold select-none text-[var(--avatar-foreground)]",
        !showImage && avatarTokenClasses[getAvatarToken(name) - 1],
        sizeClasses[size],
        className,
      )}
    >
      {showImage ? (
        <img
          src={image ?? undefined}
          alt=""
          className="size-full object-cover"
          loading="lazy"
          decoding="async"
          onError={() => setFailedSrc(image ?? null)}
        />
      ) : (
        getProfileInitials(name)
      )}
    </span>
  );
}
