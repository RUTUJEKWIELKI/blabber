import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared";

import { docsRoute, gitConfig } from "./shared";

export function baseOptions(): BaseLayoutProps {
  return {
    nav: {
      url: docsRoute,
      title: (
        <span className="font-semibold tracking-tight">
          incommon<span aria-hidden="true" className="text-[#149bf3]">.</span>
          <span className="ms-2 text-fd-muted-foreground">Docs</span>
        </span>
      ),
    },
    githubUrl: `https://github.com/${gitConfig.user}/${gitConfig.repo}`,
  };
}
