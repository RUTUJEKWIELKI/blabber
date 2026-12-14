import { ThemeProvider as NextThemesProvider } from "next-themes";
import * as React from "react";

import { migrateThemePreferences } from "@/lib/preferences";

export function ThemeProvider({
  children,
  ...props
}: React.ComponentProps<typeof NextThemesProvider>) {
  // One-time redesign reset (stored theme/accent -> light + blue) must
  // land in localStorage before next-themes reads it, otherwise the
  // first paint after the redesign would still be the old dark theme.
  // The lazy initializer runs once, before the provider below mounts.
  React.useState(() => {
    migrateThemePreferences();
    return null;
  });
  return <NextThemesProvider {...props}>{children}</NextThemesProvider>;
}

export { useTheme } from "next-themes";
