import { createMDX } from "fumadocs-mdx/next";

const withMDX = createMDX();

/** @type {import('next').NextConfig} */
const config = {
  reactStrictMode: true,
  async rewrites() {
    return [
      // Resolve the index explicitly: a missing wildcard can produce /docs/.md on Vercel.
      { source: "/docs.md", destination: "/llms.mdx/docs.md" },
      { source: "/docs.txt", destination: "/llms.mdx/docs.md" },
      {
        source: "/docs/:path+.md",
        destination: "/llms.mdx/docs/:path*.md",
      },
      {
        source: "/docs/:path+.txt",
        destination: "/llms.mdx/docs/:path*.md",
      },
    ];
  },
};

export default withMDX(config);
