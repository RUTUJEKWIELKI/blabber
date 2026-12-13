import { cn } from "@blabber/ui/lib/utils";

import { getProfileInitials } from "@/lib/user";

type AvatarSize = "sm" | "md" | "lg";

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
        "flex shrink-0 items-center justify-center overflow-hidden rounded-avatar bg-muted font-semibold text-foreground",
        sizeClasses[size],
        className,
      )}
    >
      {image ? (
        <img src={image} alt="" className="size-full object-cover" />
      ) : (
        getProfileInitials(name)
      )}
    </span>
  );
}
