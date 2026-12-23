import { cn } from "@blabber/ui/lib/utils";
import { useState } from "react";

import { profileCoverStyle } from "@/lib/profile-cover";

import "./profile-identity.css";

const SVG_COVER_ASPECT = ["xMidYMid", "slice"].join(" ");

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
    <figure
      aria-hidden="true"
      style={compactFallback ? profileCoverStyle : undefined}
      data-cover-kind={visibleBannerUrl ? "artwork" : "preset"}
      className={cn(
        "w-full overflow-hidden",
        compactFallback ? "identity-artwork" : "h-28 sm:h-40",
        BANNER_STYLES[preset],
        className,
      )}
    >
      {visibleBannerUrl ? (
        <img src={visibleBannerUrl} alt="" className="size-full object-cover" onError={() => setFailedUrl(visibleBannerUrl)} />
      ) : preset === "green" ? (
        <svg viewBox="0 0 640 240" preserveAspectRatio={SVG_COVER_ASPECT} fill="none" focusable="false" className="size-full text-primary-text">
          <circle cx="451" cy="68" r="34" fill="currentColor" opacity=".48" />
          <path d="M-32 174 124 48l144 122 67-47 106 75L673 47v209H-32Z" fill="currentColor" opacity=".16" />
          <path d="m-26 218 168-109 149 108 68-42 96 53L674 99v157H-26Z" fill="currentColor" opacity=".34" />
          <g stroke="currentColor" strokeWidth="1.25" opacity=".38">
            <path d="m-20 142 144-112 151 127 62-42" />
            <path d="m-20 131 144-112 151 127 62-42" />
            <path d="m-20 120 144-112 151 127 62-42" />
          </g>
        </svg>
      ) : null}
    </figure>
  );
}
