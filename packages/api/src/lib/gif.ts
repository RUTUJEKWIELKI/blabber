import { violatesContentPolicy } from "@blabber/auth/content-policy";

import { fetchWithTimeout, getBreaker } from "./resilience";

/**
 * GIF search proxy (Etap 1): Tenor (TENOR_API_KEY) preferred, Giphy
 * (GIPHY_API_KEY) fallback. Keys stay server-side; without either key the
 * API reports configured:false and the UI shows no GIF button at all.
 */

export type GifProvider = "tenor" | "giphy";

export type GifConfig = { provider: GifProvider; apiKey: string };

export function readGifConfig(
  env: Record<string, string | undefined> = process.env,
): GifConfig | null {
  const tenor = env.TENOR_API_KEY?.trim();
  if (tenor) return { provider: "tenor", apiKey: tenor };
  const giphy = env.GIPHY_API_KEY?.trim();
  if (giphy) return { provider: "giphy", apiKey: giphy };
  return null;
}

export type GifResult = { id: string; title: string; url: string; previewUrl: string };

type TenorResponse = {
  results?: {
    id?: string;
    content_description?: string;
    media_formats?: Record<string, { url?: string } | undefined>;
  }[];
};

type GiphyResponse = {
  data?: {
    id?: string;
    title?: string;
    rating?: string;
    images?: Record<string, { url?: string } | undefined>;
  }[];
};

export function parseTenorResults(body: unknown): GifResult[] {
  const results = (body as TenorResponse)?.results ?? [];
  const items: GifResult[] = [];
  for (const item of results) {
    const url = item.media_formats?.gif?.url;
    const previewUrl = item.media_formats?.tinygif?.url ?? url;
    if (!item.id || !url || !previewUrl || violatesContentPolicy(item.content_description, url, previewUrl)) continue;
    items.push({ id: item.id, title: item.content_description ?? "", url, previewUrl });
  }
  return items;
}

export function parseGiphyResults(body: unknown): GifResult[] {
  const data = (body as GiphyResponse)?.data ?? [];
  const items: GifResult[] = [];
  for (const item of data) {
    const url = item.images?.original?.url;
    const previewUrl = item.images?.fixed_width_small?.url ?? item.images?.preview_gif?.url ?? url;
    if (!item.id || !url || !previewUrl || item.rating !== "g") continue;
    if (violatesContentPolicy(item.title, url, previewUrl)) continue;
    items.push({ id: item.id, title: item.title ?? "", url, previewUrl });
  }
  return items;
}

export function gifSearchUrl(config: GifConfig, query: string, limit: number): string {
  const q = encodeURIComponent(query);
  if (config.provider === "tenor") {
    return `https://tenor.googleapis.com/v2/search?q=${q}&key=${encodeURIComponent(config.apiKey)}&limit=${limit}&media_filter=gif,tinygif&contentfilter=high`;
  }
  return `https://api.giphy.com/v1/gifs/search?q=${q}&api_key=${encodeURIComponent(config.apiKey)}&limit=${limit}&rating=g`;
}

export const GIF_TIMEOUT_MS = 5_000;

/**
 * Search GIFs. RC1 degradation: a slow/dead provider (timeout, 5xx,
 * open circuit) returns an empty result with degraded:true instead of
 * throwing a 502 into the chat UI — the picker just shows no results
 * until the provider recovers.
 */
export async function searchGifs(
  query: string,
  deps?: { config?: GifConfig | null; fetchFn?: typeof fetch; limit?: number; timeoutMs?: number },
): Promise<{ configured: boolean; provider?: GifProvider; items: GifResult[]; degraded?: boolean }> {
  const config = deps?.config === undefined ? readGifConfig() : deps.config;
  if (!config) return { configured: false, items: [] };
  if (violatesContentPolicy(query)) return { configured: true, provider: config.provider, items: [] };
  const limit = Math.min(Math.max(deps?.limit ?? 24, 1), 50);
  try {
    const body = await getBreaker(`gif:${config.provider}`, {
      failureThreshold: 3,
      resetMs: 60_000,
    }).run(async () => {
      const response = await fetchWithTimeout(
        deps?.fetchFn ?? fetch,
        gifSearchUrl(config, query, limit),
        { headers: { accept: "application/json" } },
        deps?.timeoutMs ?? GIF_TIMEOUT_MS,
      );
      if (!response.ok) throw new Error(`GIF provider returned ${response.status}`);
      return (await response.json()) as unknown;
    });
    return {
      configured: true,
      provider: config.provider,
      items: config.provider === "tenor" ? parseTenorResults(body) : parseGiphyResults(body),
    };
  } catch {
    return { configured: true, provider: config.provider, items: [], degraded: true };
  }
}
