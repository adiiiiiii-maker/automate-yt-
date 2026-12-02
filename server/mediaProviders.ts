export type StockMediaProviderId = 'pixabay' | 'unsplash';
export type VisualEngineProviderId = StockMediaProviderId | 'sharp-original';
export type StockMediaType = 'image' | 'video';

export const ALL_STOCK_PROVIDERS: StockMediaProviderId[] = ['pixabay', 'unsplash'];

export interface MediaProviderStatusInfo {
  id: VisualEngineProviderId;
  name: string;
  role: 'primary' | 'fallback' | 'builtin';
  capabilities: StockMediaType[];
  configured: boolean;
  available: boolean;
  requiresApiKey: boolean;
  envVar: string | null;
  optional: boolean;
  status: 'connected' | 'ready_builtin' | 'not_configured';
  note: string;
  priority: number;
}

export interface StockMediaItem {
  id: string;
  provider: StockMediaProviderId;
  mediaType: StockMediaType;
  imageUrl: string;
  previewUrl: string;
  videoUrl?: string;
  durationSec?: number;
  width: number;
  height: number;
  author: string;
  license: string;
  sourcePageUrl: string;
}

export interface StockImageFetchResult {
  buffer: Buffer;
  provider: StockMediaProviderId;
  sourceUrl: string;
  author: string;
  license: string;
}

export interface StockVideoFetchResult {
  buffer: Buffer;
  provider: 'pixabay';
  sourceUrl: string;
  durationSec: number;
  author: string;
  license: string;
}

const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const MAX_VIDEO_BYTES = 25 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 9000;

const PROVIDER_CDN_ALLOWLIST: Record<StockMediaProviderId, string[]> = {
  pixabay: ['pixabay.com', 'cdn.pixabay.com'],
  unsplash: ['images.unsplash.com', 'plus.unsplash.com'],
};

function isAllowedMediaUrl(rawUrl: string, provider: StockMediaProviderId): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    // Explicitly deny loopback / private IP literals
    if (
      host === 'localhost' ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      host === '::1'
    ) {
      return false;
    }
    const allowedHosts = PROVIDER_CDN_ALLOWLIST[provider];
    return allowedHosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
  } catch {
    return false;
  }
}

export function isPixabayConfigured(): boolean {
  const v = process.env.PIXABAY_API_KEY?.trim();
  return Boolean(v && v !== 'MY_PIXABAY_API_KEY');
}

export function isUnsplashConfigured(): boolean {
  const v = process.env.UNSPLASH_ACCESS_KEY?.trim();
  return Boolean(v && v !== 'MY_UNSPLASH_ACCESS_KEY');
}

export function sanitizeProviderOrder(input?: unknown): StockMediaProviderId[] {
  const validSet = new Set<StockMediaProviderId>(ALL_STOCK_PROVIDERS);
  const picked: StockMediaProviderId[] = [];

  if (Array.isArray(input)) {
    for (const item of input) {
      const id = String(item || '').trim().toLowerCase() as StockMediaProviderId;
      if (validSet.has(id) && !picked.includes(id)) {
        picked.push(id);
      }
    }
  } else if (typeof input === 'string' && input.trim()) {
    for (const part of input.split(',')) {
      const id = part.trim().toLowerCase() as StockMediaProviderId;
      if (validSet.has(id) && !picked.includes(id)) {
        picked.push(id);
      }
    }
  }

  for (const fallback of ALL_STOCK_PROVIDERS) {
    if (!picked.includes(fallback)) {
      picked.push(fallback);
    }
  }
  return picked;
}

export function resolveProviderOrder(userOrder?: StockMediaProviderId[]): StockMediaProviderId[] {
  if (userOrder && userOrder.length > 0) {
    return sanitizeProviderOrder(userOrder);
  }
  const envOrder = process.env.MEDIA_PROVIDER_ORDER?.trim();
  if (envOrder) {
    return sanitizeProviderOrder(envOrder);
  }
  return [...ALL_STOCK_PROVIDERS];
}

export function getMediaProvidersStatus(
  userOrder?: StockMediaProviderId[]
): {
  providers: MediaProviderStatusInfo[];
  activeOrder: StockMediaProviderId[];
  anyStockProviderAvailable: boolean;
} {
  const order = resolveProviderOrder(userOrder);

  const metaById: Record<StockMediaProviderId, Omit<MediaProviderStatusInfo, 'priority'>> = {
    pixabay: {
      id: 'pixabay',
      name: 'Pixabay (Images & Videos)',
      role: 'primary',
      capabilities: ['image', 'video'],
      configured: isPixabayConfigured(),
      available: isPixabayConfigured(),
      requiresApiKey: true,
      envVar: 'PIXABAY_API_KEY',
      optional: true,
      status: isPixabayConfigured() ? 'connected' : 'not_configured',
      note: isPixabayConfigured()
        ? 'Primary provider connected — sourcing royalty-free stock images and video clips.'
        : 'Primary stock image & video provider. Add PIXABAY_API_KEY in Secrets to enable.',
    },
    unsplash: {
      id: 'unsplash',
      name: 'Unsplash (Photos Only)',
      role: 'fallback',
      capabilities: ['image'],
      configured: isUnsplashConfigured(),
      available: isUnsplashConfigured(),
      requiresApiKey: true,
      envVar: 'UNSPLASH_ACCESS_KEY',
      optional: true,
      status: isUnsplashConfigured() ? 'connected' : 'not_configured',
      note: isUnsplashConfigured()
        ? 'Fallback photo provider connected — sourcing high-resolution photography when Pixabay has no match.'
        : 'Fallback photo provider (photos only). Add UNSPLASH_ACCESS_KEY in Secrets to enable.',
    },
  };

  const stockList: MediaProviderStatusInfo[] = order.map((id, idx) => ({
    ...metaById[id],
    priority: idx + 1,
  }));

  const builtInSharp: MediaProviderStatusInfo = {
    id: 'sharp-original',
    name: 'NEXORA Local Frame Renderer (Sharp)',
    role: 'builtin',
    capabilities: ['image'],
    configured: true,
    available: true,
    requiresApiKey: false,
    envVar: null,
    optional: false,
    status: 'ready_builtin',
    note: 'Built-in local graphics compositor used automatically when external stock keys are not set or return 0 matches.',
    priority: stockList.length + 1,
  };

  return {
    providers: [...stockList, builtInSharp],
    activeOrder: order,
    anyStockProviderAvailable: stockList.some((p) => p.available),
  };
}

function cleanSearchQuery(raw: string): string {
  const cleaned = raw
    .replace(/[^a-zA-Z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return cleaned || 'modern technology studio';
}

// --- Real Provider Adapters: Pixabay (Images & Videos) + Unsplash (Photos Only) ---

async function searchPixabayImages(
  query: string,
  orientation: 'landscape' | 'portrait',
  limit: number
): Promise<StockMediaItem[]> {
  const apiKey = process.env.PIXABAY_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_PIXABAY_API_KEY') return [];

  const pxOrientation = orientation === 'portrait' ? 'vertical' : 'horizontal';
  const url = `https://pixabay.com/api/?key=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(
    query
  )}&image_type=photo&orientation=${pxOrientation}&safesearch=true&per_page=${Math.max(
    3,
    Math.min(12, limit)
  )}`;

  const resp = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!resp.ok) return [];

  const data = (await resp.json()) as {
    hits?: Array<{
      id?: number;
      largeImageURL?: string;
      webformatURL?: string;
      previewURL?: string;
      imageWidth?: number;
      imageHeight?: number;
      user?: string;
      pageURL?: string;
    }>;
  };

  const results: StockMediaItem[] = [];
  for (const hit of data.hits || []) {
    const imageUrl = hit.largeImageURL || hit.webformatURL || '';
    if (!imageUrl || !isAllowedMediaUrl(imageUrl, 'pixabay')) continue;
    results.push({
      id: `pixabay_img_${hit.id ?? results.length}`,
      provider: 'pixabay',
      mediaType: 'image',
      imageUrl,
      previewUrl:
        hit.previewURL && isAllowedMediaUrl(hit.previewURL, 'pixabay') ? hit.previewURL : imageUrl,
      width: Number(hit.imageWidth || 1280),
      height: Number(hit.imageHeight || 720),
      author: hit.user || 'Pixabay Contributor',
      license: 'Pixabay Content License (Royalty-Free)',
      sourcePageUrl: hit.pageURL || 'https://pixabay.com',
    });
  }
  return results.slice(0, limit);
}

async function searchPixabayVideos(
  query: string,
  orientation: 'landscape' | 'portrait',
  limit: number
): Promise<StockMediaItem[]> {
  const apiKey = process.env.PIXABAY_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_PIXABAY_API_KEY') return [];

  const url = `https://pixabay.com/api/videos/?key=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(
    query
  )}&video_type=all&safesearch=true&per_page=${Math.max(3, Math.min(12, limit))}`;

  const resp = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!resp.ok) return [];

  const data = (await resp.json()) as {
    hits?: Array<{
      id?: number;
      duration?: number;
      user?: string;
      pageURL?: string;
      videos?: {
        large?: { url?: string; width?: number; height?: number; thumbnail?: string };
        medium?: { url?: string; width?: number; height?: number; thumbnail?: string };
        small?: { url?: string; width?: number; height?: number; thumbnail?: string };
      };
    }>;
  };

  const results: StockMediaItem[] = [];
  for (const hit of data.hits || []) {
    const rendition = hit.videos?.medium?.url
      ? hit.videos.medium
      : hit.videos?.small?.url
      ? hit.videos.small
      : hit.videos?.large;
    const videoUrl = rendition?.url || '';
    if (!videoUrl || !isAllowedMediaUrl(videoUrl, 'pixabay')) continue;

    const thumbCandidate =
      rendition?.thumbnail || hit.videos?.small?.thumbnail || hit.videos?.large?.thumbnail || '';
    const safeThumb =
      thumbCandidate && isAllowedMediaUrl(thumbCandidate, 'pixabay') ? thumbCandidate : '';

    results.push({
      id: `pixabay_vid_${hit.id ?? results.length}`,
      provider: 'pixabay',
      mediaType: 'video',
      imageUrl: safeThumb,
      previewUrl: safeThumb,
      videoUrl,
      durationSec: Number(hit.duration || 0),
      width: Number(rendition?.width || 1280),
      height: Number(rendition?.height || 720),
      author: hit.user || 'Pixabay Contributor',
      license: 'Pixabay Content License (Royalty-Free)',
      sourcePageUrl: hit.pageURL || 'https://pixabay.com',
    });
  }

  // Prefer matching orientation when available
  results.sort((a, b) => {
    const aMatches = orientation === 'portrait' ? a.height >= a.width : a.width >= a.height;
    const bMatches = orientation === 'portrait' ? b.height >= b.width : b.width >= b.height;
    if (aMatches === bMatches) return 0;
    return aMatches ? -1 : 1;
  });

  return results.slice(0, limit);
}

async function searchUnsplashPhotos(
  query: string,
  orientation: 'landscape' | 'portrait',
  limit: number
): Promise<StockMediaItem[]> {
  const accessKey = process.env.UNSPLASH_ACCESS_KEY?.trim();
  if (!accessKey || accessKey === 'MY_UNSPLASH_ACCESS_KEY') return [];

  const url = `https://api.unsplash.com/search/photos?query=${encodeURIComponent(
    query
  )}&orientation=${orientation}&content_filter=high&per_page=${Math.max(3, Math.min(12, limit))}`;

  const resp = await fetch(url, {
    headers: {
      Authorization: `Client-ID ${accessKey}`,
      'Accept-Version': 'v1',
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!resp.ok) return [];

  const data = (await resp.json()) as {
    results?: Array<{
      id?: string;
      width?: number;
      height?: number;
      urls?: { regular?: string; small?: string };
      user?: { name?: string };
      links?: { html?: string };
    }>;
  };

  const results: StockMediaItem[] = [];
  for (const item of data.results || []) {
    const imageUrl = item.urls?.regular || item.urls?.small || '';
    if (!imageUrl || !isAllowedMediaUrl(imageUrl, 'unsplash')) continue;
    results.push({
      id: `unsplash_${item.id ?? results.length}`,
      provider: 'unsplash',
      mediaType: 'image',
      imageUrl,
      previewUrl:
        item.urls?.small && isAllowedMediaUrl(item.urls.small, 'unsplash')
          ? item.urls.small
          : imageUrl,
      width: Number(item.width || 1280),
      height: Number(item.height || 720),
      author: item.user?.name || 'Unsplash Photographer',
      license: 'Unsplash License (Free Commercial Use)',
      sourcePageUrl: item.links?.html || 'https://unsplash.com',
    });
  }
  return results.slice(0, limit);
}

async function searchSingleProvider(
  provider: StockMediaProviderId,
  query: string,
  orientation: 'landscape' | 'portrait',
  mediaType: 'image' | 'video' | 'all',
  limit: number
): Promise<StockMediaItem[]> {
  try {
    if (provider === 'pixabay') {
      if (mediaType === 'video') {
        return await searchPixabayVideos(query, orientation, limit);
      }
      if (mediaType === 'all') {
        const half = Math.max(1, Math.ceil(limit / 2));
        const [videos, images] = await Promise.all([
          searchPixabayVideos(query, orientation, half),
          searchPixabayImages(query, orientation, limit),
        ]);
        return [...videos, ...images].slice(0, limit);
      }
      return await searchPixabayImages(query, orientation, limit);
    }

    if (provider === 'unsplash') {
      // Unsplash is strictly photos only
      if (mediaType === 'video') return [];
      return await searchUnsplashPhotos(query, orientation, limit);
    }

    return [];
  } catch {
    return [];
  }
}

/**
 * Searches real stock media across Pixabay (primary: images & videos) and Unsplash (fallback: photos only).
 * Never returns fake URLs or placeholder media.
 */
export async function searchStockMedia(params: {
  query: string;
  orientation: 'landscape' | 'portrait';
  mediaType?: 'image' | 'video' | 'all';
  preferredOrder?: StockMediaProviderId[];
  specificProvider?: StockMediaProviderId;
  limit?: number;
}): Promise<{
  items: StockMediaItem[];
  providerUsed: StockMediaProviderId | null;
  attemptedProviders: StockMediaProviderId[];
}> {
  const cleanQuery = cleanSearchQuery(params.query);
  const mediaType = params.mediaType || 'image';
  const limit = Math.max(1, Math.min(12, params.limit || 6));
  const order = params.specificProvider
    ? [params.specificProvider]
    : resolveProviderOrder(params.preferredOrder);

  const attempted: StockMediaProviderId[] = [];
  for (const provider of order) {
    if (provider === 'pixabay' && !isPixabayConfigured()) continue;
    if (provider === 'unsplash' && (!isUnsplashConfigured() || mediaType === 'video')) continue;

    attempted.push(provider);
    const hits = await searchSingleProvider(provider, cleanQuery, params.orientation, mediaType, limit);
    if (hits.length > 0) {
      return { items: hits, providerUsed: provider, attemptedProviders: attempted };
    }
  }

  return { items: [], providerUsed: null, attemptedProviders: attempted };
}

/**
 * Fetches an actual verified stock image buffer from Pixabay (primary) or Unsplash (fallback).
 * Returns null cleanly when neither provider is configured or returns a match.
 */
export async function fetchStockImageBuffer(params: {
  query: string;
  orientation: 'landscape' | 'portrait';
  preferredOrder?: StockMediaProviderId[];
}): Promise<StockImageFetchResult | null> {
  const searchRes = await searchStockMedia({
    query: params.query,
    orientation: params.orientation,
    mediaType: 'image',
    preferredOrder: params.preferredOrder,
    limit: 3,
  });

  for (const item of searchRes.items) {
    if (!item.imageUrl || !isAllowedMediaUrl(item.imageUrl, item.provider)) continue;
    try {
      const resp = await fetch(item.imageUrl, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!resp.ok) continue;
      const contentType = (resp.headers.get('content-type') || '').toLowerCase();
      if (!contentType.startsWith('image/')) continue;

      const arr = await resp.arrayBuffer();
      if (arr.byteLength < 1024 || arr.byteLength > MAX_IMAGE_BYTES) continue;

      return {
        buffer: Buffer.from(arr),
        provider: item.provider,
        sourceUrl: item.imageUrl,
        author: item.author,
        license: item.license,
      };
    } catch {
      continue;
    }
  }

  return null;
}

/**
 * Fetches an actual verified royalty-free MP4 clip buffer from Pixabay (video-capable provider).
 * Returns null cleanly if PIXABAY_API_KEY is unset or no video match is found.
 */
export async function fetchPixabayVideoBuffer(params: {
  query: string;
  orientation: 'landscape' | 'portrait';
}): Promise<StockVideoFetchResult | null> {
  if (!isPixabayConfigured()) return null;

  const searchRes = await searchStockMedia({
    query: params.query,
    orientation: params.orientation,
    mediaType: 'video',
    specificProvider: 'pixabay',
    limit: 3,
  });

  for (const item of searchRes.items) {
    if (!item.videoUrl || !isAllowedMediaUrl(item.videoUrl, 'pixabay')) continue;
    try {
      const resp = await fetch(item.videoUrl, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!resp.ok) continue;
      const contentType = (resp.headers.get('content-type') || '').toLowerCase();
      if (!contentType.startsWith('video/')) continue;

      const arr = await resp.arrayBuffer();
      if (arr.byteLength < 10_000 || arr.byteLength > MAX_VIDEO_BYTES) continue;

      return {
        buffer: Buffer.from(arr),
        provider: 'pixabay',
        sourceUrl: item.videoUrl,
        durationSec: item.durationSec || 0,
        author: item.author,
        license: item.license,
      };
    } catch {
      continue;
    }
  }

  return null;
}

/**
 * Live server-side connectivity check for Pixabay (Images & Videos) and Unsplash (Photos Only).
 */
export async function testConfiguredMediaProviders(
  userOrder?: StockMediaProviderId[]
): Promise<
  Array<{
    id: StockMediaProviderId;
    name: string;
    configured: boolean;
    reachable: boolean;
    resultCount: number;
    message: string;
  }>
> {
  const { providers } = getMediaProvidersStatus(userOrder);
  const stockProviders = providers.filter(
    (p): p is MediaProviderStatusInfo & { id: StockMediaProviderId } => p.id !== 'sharp-original'
  );

  const checks = await Promise.all(
    stockProviders.map(async (p) => {
      if (!p.configured) {
        return {
          id: p.id,
          name: p.name,
          configured: false,
          reachable: false,
          resultCount: 0,
          message: `Not configured. Set ${p.envVar} in Settings > Secrets to activate.`,
        };
      }
      try {
        if (p.id === 'pixabay') {
          const [imgs, vids] = await Promise.all([
            searchPixabayImages('technology studio', 'landscape', 2),
            searchPixabayVideos('technology', 'landscape', 2),
          ]);
          const total = imgs.length + vids.length;
          return {
            id: p.id,
            name: p.name,
            configured: true,
            reachable: total > 0,
            resultCount: total,
            message:
              total > 0
                ? `Connected — verified ${imgs.length} image(s) and ${vids.length} video clip(s).`
                : 'Configured, but Pixabay returned 0 matches or rejected the API key.',
          };
        }

        const photos = await searchUnsplashPhotos('technology studio', 'landscape', 2);
        return {
          id: p.id,
          name: p.name,
          configured: true,
          reachable: photos.length > 0,
          resultCount: photos.length,
          message:
            photos.length > 0
              ? `Connected — verified ${photos.length} real Unsplash photo(s).`
              : 'Configured, but Unsplash returned 0 matches or rejected the Access Key.',
        };
      } catch (err) {
        return {
          id: p.id,
          name: p.name,
          configured: true,
          reachable: false,
          resultCount: 0,
          message: err instanceof Error ? err.message : 'Provider request failed.',
        };
      }
    })
  );

  return checks;
}
