import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
  MarkdownCopyButton,
  ViewOptionsPopover,
} from "fumadocs-ui/layouts/docs/page";
import { createRelativeLink } from "fumadocs-ui/mdx";
import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { getMDXComponents } from "@/components/mdx";
import { appName, docsRoute, getPageImageUrl, gitConfig } from "@/lib/shared";
import { source } from "@/lib/source";

export default async function Page(props: PageProps<"/docs/[[...slug]]">) {
  const params = await props.params;
  const page = source.getPage(params.slug);
  if (!page) notFound();

  const { body: MDX, toc } = await page.data.load();
  const markdownUrl = `${page.url}.md`;

  return (
    <DocsPage toc={toc} full={page.data.full}>
      <header className="guide-jacket">
        <div className="guide-imprint">
          <span aria-hidden="true" className="guide-mark"><i /><i /><i /></span>
          {page.url !== docsRoute ? <Link href={docsRoute}>{appName}</Link> : <span>{appName}</span>}
        </div>
        <DocsTitle>{page.data.title}</DocsTitle>
      <DocsDescription className="guide-description">{page.data.description}</DocsDescription>
      <div className="guide-actions">
        <MarkdownCopyButton markdownUrl={markdownUrl} />
        <ViewOptionsPopover
          markdownUrl={markdownUrl}
          githubUrl={`https://github.com/${gitConfig.user}/${gitConfig.repo}/blob/${gitConfig.branch}/apps/fumadocs/content/docs/${encodeURI(page.path)}`}
        />
      </div>
      </header>
      <DocsBody>
        <MDX
          components={getMDXComponents({
            // this allows you to link to other pages with relative file paths
            a: createRelativeLink(source, page),
          })}
        />
      </DocsBody>
    </DocsPage>
  );
}

export async function generateStaticParams() {
  return source.generateParams();
}

export async function generateMetadata(props: PageProps<"/docs/[[...slug]]">): Promise<Metadata> {
  const params = await props.params;
  const page = source.getPage(params.slug);
  if (!page) notFound();

  const image = getPageImageUrl(page).url;
  return {
    title: page.data.title,
    description: page.data.description,
    openGraph: {
      images: [{ url: image, type: "image/png", width: 1200, height: 630, alt: page.data.title }],
    },
    twitter: { card: "summary_large_image", images: [{ url: image, alt: page.data.title }] },
  };
}
