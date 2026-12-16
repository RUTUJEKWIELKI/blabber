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
  className,
}: {
  bannerUrl?: string | null;
  bannerStyle?: string | null;
  className?: string;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const preset = bannerStyle && Object.hasOwn(BANNER_STYLES, bannerStyle) ? bannerStyle : "green";
  return (
    <figure aria-hidden="true" className={cn("h-28 w-full overflow-hidden sm:h-40", BANNER_STYLES[preset], className)}>
      {bannerUrl && bannerUrl !== failedUrl ? (
        <img src={bannerUrl} alt="" className="size-full object-cover" onError={() => setFailedUrl(bannerUrl)} />
      ) : preset === "green" ? (
        <svg viewBox="0 0 720 160" preserveAspectRatio="none" fill="none" className="size-full text-primary">
          <path d="M0 130C228 12 348 240 720 34V160H0Z" fill="currentColor" opacity=".13" />
          <path d="M0 46C290 220 376 -90 720 94V0H0Z" fill="currentColor" opacity=".12" />
          <g stroke="currentColor" opacity=".36">
            {Array.from({ length: 16 }, (_, i) => (
              <path
                key={i}
                d={`M-8 ${106 + i * 6} C188 ${-160 + i * 11} 364 ${340 - i * 4} 728 ${-60 + i * 12}`}
              />
            ))}
          </g>
        </svg>
      ) : null}
    </figure>
  );
}
