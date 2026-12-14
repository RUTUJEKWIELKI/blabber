import { cn } from "@blabber/ui/lib/utils";

type BrandWordmarkProps = {
  className?: string;
};

export function BrandWordmark({ className }: BrandWordmarkProps) {
  return <span className={cn("brand-wordmark select-none", className)}>incommon</span>;
}
