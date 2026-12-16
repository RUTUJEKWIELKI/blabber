import type { Metadata } from "next";
import { RootProvider } from "fumadocs-ui/provider/next";

import { appName } from "@/lib/shared";

import "./global.css";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.DOCS_ORIGIN ?? "http://localhost:4000"),
  title: { default: appName, template: "%s | " + appName },
};

export default function Layout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="flex flex-col min-h-screen">
        <RootProvider>{children}</RootProvider>
      </body>
    </html>
  );
}
