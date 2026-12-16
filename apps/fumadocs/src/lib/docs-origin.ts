// Social images are rendered at build time. Never infer their host from a request.
export function docsMetadataBase(env: NodeJS.ProcessEnv): URL {
  const host = env.VERCEL_PROJECT_PRODUCTION_URL?.trim() || env.VERCEL_URL?.trim();
  const origin = env.DOCS_ORIGIN?.trim() || (host ? `https://${host}` : "http://localhost:4000");
  const url = URL.parse(origin);

  if (!url || !["http:", "https:"].includes(url.protocol) || url.href !== `${url.origin}/`) {
    throw new Error("Docs metadata requires an HTTP(S) origin without credentials, path or query.");
  }

  return url;
}
