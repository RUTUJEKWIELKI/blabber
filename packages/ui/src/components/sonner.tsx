"use client";

import {
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useTheme } from "next-themes";
import { Toaster as Sonner, type ToasterProps } from "sonner";

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme();

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      className="toaster group"
      gap={8}
      icons={{
        success: <CircleCheckIcon className="size-4 text-success" />,
        info: <InfoIcon className="size-4 text-info" />,
        warning: <TriangleAlertIcon className="size-4 text-warning" />,
        error: <OctagonXIcon className="size-4 text-destructive" />,
        loading: <Loader2Icon className="size-4 animate-spin motion-reduce:animate-none" />,
      }}
      style={
        {
          "--normal-bg": "var(--surface-elevated)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius-panel)",
          zIndex: "var(--layer-toast)",
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          toast:
            "cn-toast max-w-[calc(100dvw-2rem)] rounded-(--radius-panel) border border-border bg-surface-elevated text-popover-foreground shadow-(--shadow-popover)",
          title: "text-sm font-semibold",
          description: "text-meta text-muted-foreground",
          actionButton: "min-h-11 rounded-full bg-primary px-4 font-semibold text-primary-foreground hover:bg-primary-hover",
          cancelButton: "min-h-11 rounded-full bg-secondary px-4 font-medium text-secondary-foreground",
          closeButton:
            "rounded-full border-border bg-popover text-muted-foreground hover:text-foreground",
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
