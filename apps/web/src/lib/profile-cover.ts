import type { CSSProperties } from "react";

// The card container, not the viewport, chooses its layout. These are also
// the aspect ratios used by the upload editor to preview the saved artwork.
export const PROFILE_COVER_RATIOS = {
  phone: 2,
  tablet: 2.5,
  desktop: 2.5,
} as const;

export const profileCoverStyle: CSSProperties & {
  "--profile-cover-phone": number;
  "--profile-cover-wide": number;
} = {
  "--profile-cover-phone": PROFILE_COVER_RATIOS.phone,
  "--profile-cover-wide": PROFILE_COVER_RATIOS.desktop,
};
