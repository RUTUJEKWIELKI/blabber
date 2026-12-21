import { ArrowUpRight, Braces, Server } from "lucide-react";

import { useI18n } from "@/lib/i18n";
import { productLandingCopy } from "@/lib/i18n/product-landing";

export function LandingBuilders() {
  const { language } = useI18n();
  const copy = productLandingCopy(language);
  const items = [
    { href: "/docs/self-hosting", title: copy.hostTitle, body: copy.hostBody, Icon: Server },
    { href: "/docs/apps-and-games", title: copy.apiTitle, body: copy.apiBody, Icon: Braces },
  ];

  return (
    <section className="product-builders" aria-labelledby="builders-title">
      <header>
        <h2 id="builders-title">{copy.builderTitle}</h2>
        <a href="/docs">{copy.documentation}<ArrowUpRight aria-hidden="true" className="size-4" /></a>
      </header>
      <ul role="list">
        {items.map(({ href, title, body, Icon }) => (
          <li key={href}>
            <Icon aria-hidden="true" className="product-builder-icon" />
            <h3><a href={href}>{title}<ArrowUpRight aria-hidden="true" className="size-4" /></a></h3>
            <p>{body}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
