import { Button } from "@blabber/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@blabber/ui/components/dropdown-menu";
import { Moon, Sun } from "lucide-react";

import { useTheme } from "@/components/theme-provider";
import { useI18n } from "@/lib/i18n";

export function ModeToggle({ showLabel = false }: { showLabel?: boolean }) {
  const { theme, setTheme } = useTheme();
  const { t } = useI18n();
  const themeLabel = t(theme === "light" ? "common.themeLight" : theme === "dark" ? "common.themeDark" : "common.themeSystem");

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        title={showLabel ? t("common.themeToggle") : undefined}
        render={<Button
          variant="ghost"
          size={showLabel ? "sm" : "icon"}
          className={showLabel ? "min-h-11 min-w-11 rounded-full px-0 xl:px-3" : "min-h-11 min-w-11 rounded-full"}
        />}
      >
        <span aria-hidden="true" className="relative inline-grid size-5 place-items-center">
          <Sun className="size-5 scale-100 rotate-0 transition-all dark:scale-0 dark:-rotate-90" />
          <Moon className="absolute size-5 scale-0 rotate-90 transition-all dark:scale-100 dark:rotate-0" />
        </span>
        {showLabel && <bdi aria-hidden="true" className="hidden xl:inline">{themeLabel}</bdi>}
        <span className="sr-only">{t("common.themeToggle")}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem className="min-h-11 cursor-pointer" onClick={() => setTheme("light")}>
          {t("common.themeLight")}
        </DropdownMenuItem>
        <DropdownMenuItem className="min-h-11 cursor-pointer" onClick={() => setTheme("dark")}>
          {t("common.themeDark")}
        </DropdownMenuItem>
        <DropdownMenuItem className="min-h-11 cursor-pointer" onClick={() => setTheme("system")}>
          {t("common.themeSystem")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
