import { cn } from "@blabber/ui/lib/utils";
import { useState } from "react";

export const BANNER_STYLES: Record<string, string> = {
  green: "bg-[linear-gradient(115deg,color-mix(in_oklab,var(--primary)_35%,var(--card)),var(--accent)_48%,color-mix(in_oklab,var(--primary)_45%,var(--card)))]",
  clay: "bg-[#9A3B1E]",
  ink: "bg-[#26221C]",
  paper: "bg-muted",
  stripes: "bg-[repeating-linear-gradient(45deg,var(--primary)_0_12px,var(--accent)_12px_24px)]",
  dots: "bg-[radial-gradient(var(--primary)_1.5px,transparent_1.5px)] bg-[length:16px_16px] bg-accent",
};

export function ProfileBanner({
  bannerUrl,
  bannerStyle,
  compactFallback = false,
  className,
}: {
  bannerUrl?: string | null;
  bannerStyle?: string | null;
  compactFallback?: boolean;
  className?: string;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const preset = bannerStyle && Object.hasOwn(BANNER_STYLES, bannerStyle) ? bannerStyle : "green";
  const visibleBannerUrl = bannerUrl === failedUrl ? null : bannerUrl;
  return (
    <figure aria-hidden="true" className={cn(
      "h-28 w-full overflow-hidden sm:h-40",
      BANNER_STYLES[preset],
      compactFallback && !bannerUrl && "h-20 sm:h-28",
      className,
    )}>
      {visibleBannerUrl ? (
        <img src={visibleBannerUrl} alt="" className="size-full object-cover" onError={() => setFailedUrl(visibleBannerUrl)} />
      ) : preset === "green" ? (
        <svg viewBox="0 0 720 160" preserveAspectRatio="none" fill="none" className="size-full text-primary">
          <path d="M-12 136C205 155 445 43 732 29V164H-12Z" fill="currentColor" opacity=".08" />
          <g stroke="currentColor" opacity=".26">
            <path d="M-12 136C205 155 445 43 732 29" />
            <path d="M-12 147C205 166 445 54 732 40" />
            <path d="M-12 158C205 177 445 65 732 51" />
          </g>
        </svg>
      ) : null}
    </figure>
  );
}
