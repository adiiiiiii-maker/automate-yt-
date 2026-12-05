import crypto from 'crypto';
import fs from 'fs';
import sharp from 'sharp';
import { ensureMediaDir, resolveSafeMediaPath } from './media.ts';
import {
  fetchPixabayVideoBuffer,
  fetchStockImageBuffer,
  isPixabayConfigured,
  resolveProviderOrder,
  type StockMediaProviderId,
} from './mediaProviders.ts';

function escapeXml(str: string): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function wrapLines(text: string, maxCharsPerLine: number, maxLines: number): string[] {
  const words = String(text ?? '').trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';

  for (const w of words) {
    const candidate = current ? `${current} ${w}` : w;
    if (candidate.length > maxCharsPerLine && current) {
      lines.push(current);
      current = w;
      if (lines.length >= maxLines) break;
    } else {
      current = candidate;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

export interface ServerSceneFrameInput {
  sceneNumber: number;
  totalScenes: number;
  heading: string;
  onScreenText: string;
  subtitle: string;
  visualQuery: string;
  fallbackQuery?: string;
  format: '16:9' | '9:16';
  accentHex?: string;
  preferredMediaProviders?: StockMediaProviderId[];
  allowStockVideo?: boolean;
}

export interface SceneMediaAttribution {
  sceneNumber: number;
  provider:
    | StockMediaProviderId
    | 'pixabay-video'
    | 'sharp-original'
    | 'ai-video-veo'
    | 'ai-video-replicate'
    | 'ai-video-fal';
  mediaType: 'video' | 'image' | 'generated' | 'ai_video';
  author: string;
  license: string;
  sourceUrl?: string;
}

const ACCENT_PALETTE = ['#E11D48', '#3B82F6', '#10B981', '#F59E0B', '#8B5CF6'];

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'about', 'showing', 'scene',
  'visual', 'shot', 'close', 'closeup', 'background', 'dark', 'style', 'video', 'frame',
  'text', 'screen', 'overlay', 'cinematic', 'modern', 'high', 'contrast', 'clean', 'abstract',
]);

function buildSearchFallbacks(primary: string, heading: string, fallback?: string): string[] {
  const queries: string[] = [];
  const pushClean = (raw?: string) => {
    if (!raw || typeof raw !== 'string') return;
    const words = raw
      .replace(/[^a-zA-Z0-9\s]/g, ' ')
      .split(/\s+/)
      .map((w) => w.trim())
      .filter((w) => w.length >= 3 && !STOP_WORDS.has(w.toLowerCase()));
    if (words.length === 0) return;
    const q = words.slice(0, 4).join(' ');
    if (q && !queries.some((existing) => existing.toLowerCase() === q.toLowerCase())) {
      queries.push(q);
    }
    if (words.length >= 2) {
      const shortQ = words.slice(0, 2).join(' ');
      if (shortQ && !queries.some((existing) => existing.toLowerCase() === shortQ.toLowerCase())) {
        queries.push(shortQ);
      }
    }
  };
  pushClean(primary);
  pushClean(heading);
  pushClean(fallback);
  if (queries.length === 0) queries.push('technology studio');
  return queries.slice(0, 3);
}

/**
 * Renders a crisp 1280x720 (16:9) or 720x1280 (9:16) scene frame completely server-side via sharp + SVG.
 * Uses only owned/licensed stock media (Pixabay videos & images primary, Unsplash photos fallback)
 * with smart query fallbacks, and returns complete licensing attribution per scene.
 */
export async function renderServerSceneFrameBase64(
  input: ServerSceneFrameInput
): Promise<{
  frameBase64: string;
  videoClipPath?: string;
  providerUsed: StockMediaProviderId | 'pixabay-video' | 'sharp-original';
  attribution: SceneMediaAttribution;
}> {
  const safeSceneNumber = Math.max(1, Number(input?.sceneNumber) || 1);
  const safeTotalScenes = Math.max(safeSceneNumber, Number(input?.totalScenes) || 1);
  const safeHeading = String(input?.heading ?? '').trim() || `Scene ${safeSceneNumber}`;
  const safeOnScreenText = String(input?.onScreenText ?? '').trim() || safeHeading;
  const safeSubtitle = String(input?.subtitle ?? '').trim();
  const safeVisualQuery = String(input?.visualQuery ?? '').trim() || safeHeading;
  const safeFallbackQuery = typeof input?.fallbackQuery === 'string' ? input.fallbackQuery : undefined;
  const safeFormat: '16:9' | '9:16' = input?.format === '9:16' ? '9:16' : '16:9';

  const width = safeFormat === '9:16' ? 720 : 1280;
  const height = safeFormat === '9:16' ? 1280 : 720;
  const accent = input?.accentHex || ACCENT_PALETTE[(safeSceneNumber - 1) % ACCENT_PALETTE.length];
  const padX = safeFormat === '9:16' ? 56 : 88;
  const barY = safeFormat === '9:16' ? 72 : 48;
  const barWidth = width - padX * 2;
  const progressWidth = Math.round(barWidth * (safeSceneNumber / Math.max(1, safeTotalScenes)));

  const headlineLines = wrapLines(
    safeOnScreenText,
    safeFormat === '9:16' ? 18 : 28,
    4
  );
  const subLines = wrapLines(safeSubtitle, safeFormat === '9:16' ? 34 : 58, 3);

  const titleFontSize = safeFormat === '9:16' ? 50 : 58;
  const titleStartY = safeFormat === '9:16' ? 430 : 275;
  const ruleY = titleStartY + headlineLines.length * Math.round(titleFontSize * 1.24) + 16;

  const subFontSize = 24;
  const subBoxH = subLines.length > 0 ? subLines.length * 36 + 38 : 0;
  const subBoxY = height - subBoxH - (safeFormat === '9:16' ? 105 : 48);

  const orientation = safeFormat === '9:16' ? 'portrait' : 'landscape';
  const providerOrder = resolveProviderOrder(input?.preferredMediaProviders);
  const candidateQueries = buildSearchFallbacks(safeVisualQuery, safeHeading, safeFallbackQuery);

  // Attempt Pixabay stock video clip when requested and Pixabay is prioritized & configured
  let stockVideoPath: string | undefined;
  let videoAttribution: SceneMediaAttribution | null = null;
  if (input?.allowStockVideo && isPixabayConfigured() && providerOrder[0] === 'pixabay') {
    for (const q of candidateQueries) {
      const clip = await fetchPixabayVideoBuffer({
        query: q,
        orientation,
      });
      if (clip) {
        ensureMediaDir();
        const clipFilename = `clip_${crypto.randomBytes(6).toString('hex')}.mp4`;
        const safePath = resolveSafeMediaPath(clipFilename);
        fs.writeFileSync(safePath, clip.buffer);
        stockVideoPath = safePath;
        videoAttribution = {
          sceneNumber: safeSceneNumber,
          provider: 'pixabay-video',
          mediaType: 'video',
          author: clip.author,
          license: clip.license,
          sourceUrl: clip.sourceUrl,
        };
        break;
      }
    }
  }

  let stockPhoto: Awaited<ReturnType<typeof fetchStockImageBuffer>> = null;
  if (!stockVideoPath) {
    for (const q of candidateQueries) {
      stockPhoto = await fetchStockImageBuffer({
        query: q,
        orientation,
        preferredOrder: input?.preferredMediaProviders,
      });
      if (stockPhoto) break;
    }
  }

  const hasBackdropMedia = Boolean(stockVideoPath || stockPhoto);

  const overlaySvg = `
<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bgGrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0A0B0E" stop-opacity="${hasBackdropMedia ? '0.58' : '1'}"/>
      <stop offset="100%" stop-color="#151926" stop-opacity="${hasBackdropMedia ? '0.82' : '1'}"/>
    </linearGradient>
    <radialGradient id="glow" cx="82%" cy="22%" r="55%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.28"/>
      <stop offset="100%" stop-color="${accent}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#bgGrad)"/>
  <rect width="${width}" height="${height}" fill="url(#glow)"/>
  <rect x="${padX}" y="${barY}" width="${barWidth}" height="5" rx="2.5" fill="rgba(255,255,255,0.14)"/>
  <rect x="${padX}" y="${barY}" width="${progressWidth}" height="5" rx="2.5" fill="${accent}"/>
  <text x="${padX}" y="${barY + 42}" fill="rgba(244,245,247,0.72)" font-family="Noto Sans, Noto Sans Devanagari, DejaVu Sans, sans-serif" font-size="20" font-weight="600">
    ${escapeXml(`SCENE ${String(safeSceneNumber).padStart(2, '0')} / ${String(safeTotalScenes).padStart(2, '0')}  ·  ${safeHeading.slice(0, 48)}`)}
  </text>
  ${headlineLines
    .map(
      (line, idx) =>
        `<text x="${padX}" y="${titleStartY + idx * Math.round(titleFontSize * 1.24)}" fill="#FFFFFF" font-family="Noto Sans, Noto Sans Devanagari, DejaVu Sans, sans-serif" font-size="${titleFontSize}" font-weight="800">${escapeXml(line)}</text>`
    )
    .join('\n  ')}
  <rect x="${padX}" y="${ruleY}" width="96" height="6" rx="3" fill="${accent}"/>
  ${
    subLines.length > 0
      ? `<rect x="${padX}" y="${subBoxY}" width="${barWidth}" height="${subBoxH}" rx="10" fill="rgba(10,11,14,0.86)" stroke="rgba(255,255,255,0.16)" stroke-width="1"/>
         ${subLines
           .map(
             (line, idx) =>
               `<text x="${padX + 26}" y="${subBoxY + 42 + idx * 36}" fill="#F8FAFC" font-family="Noto Sans, Noto Sans Devanagari, DejaVu Sans, sans-serif" font-size="${subFontSize}" font-weight="500">${escapeXml(line)}</text>`
           )
           .join('\n         ')}`
      : ''
  }
</svg>`;

  if (stockVideoPath && videoAttribution) {
    const overlayPng = await sharp(Buffer.from(overlaySvg)).png().toBuffer();
    return {
      frameBase64: `data:image/png;base64,${overlayPng.toString('base64')}`,
      videoClipPath: stockVideoPath,
      providerUsed: 'pixabay-video',
      attribution: videoAttribution,
    };
  }

  let pngBuffer: Buffer;
  let providerUsed: StockMediaProviderId | 'sharp-original' = 'sharp-original';
  let attribution: SceneMediaAttribution = {
    sceneNumber: safeSceneNumber,
    provider: 'sharp-original',
    mediaType: 'generated',
    author: 'NEXORA Studio Compositor',
    license: 'Owned Original Graphic (Sharp/SVG)',
  };

  if (stockPhoto) {
    try {
      const baseImg = await sharp(stockPhoto.buffer)
        .resize(width, height, { fit: 'cover', position: 'center' })
        .png()
        .toBuffer();
      pngBuffer = await sharp(baseImg)
        .composite([{ input: Buffer.from(overlaySvg) }])
        .png()
        .toBuffer();
      providerUsed = stockPhoto.provider;
      attribution = {
        sceneNumber: safeSceneNumber,
        provider: stockPhoto.provider,
        mediaType: 'image',
        author: stockPhoto.author,
        license: stockPhoto.license,
        sourceUrl: stockPhoto.sourceUrl,
      };
    } catch {
      pngBuffer = await sharp(Buffer.from(overlaySvg)).png().toBuffer();
    }
  } else {
    pngBuffer = await sharp(Buffer.from(overlaySvg)).png().toBuffer();
  }

  return {
    frameBase64: `data:image/png;base64,${pngBuffer.toString('base64')}`,
    providerUsed,
    attribution,
  };
}

/**
 * Renders a YouTube-compatible 1280x720 PNG thumbnail completely server-side via sharp
 * and the configurable stock media provider waterfall.
 */
export async function renderServerThumbnail(params: {
  headline: string;
  subheadline: string;
  kicker: string;
  bgStart: string;
  bgEnd: string;
  accentColor: string;
  textColor: string;
  visualQuery?: string;
  fallbackQuery?: string;
  preferredMediaProviders?: StockMediaProviderId[];
}): Promise<{
  thumbnailId: string;
  thumbnailUrl: string;
  thumbnailPath: string;
  base64: string;
  providerUsed: StockMediaProviderId | 'sharp-original';
}> {
  ensureMediaDir();
  const width = 1280;
  const height = 720;
  const accent = /^#[0-9a-f]{3,8}$/i.test(params.accentColor) ? params.accentColor : '#E11D48';
  const bg1 = /^#[0-9a-f]{3,8}$/i.test(params.bgStart) ? params.bgStart : '#0A0B0E';
  const bg2 = /^#[0-9a-f]{3,8}$/i.test(params.bgEnd) ? params.bgEnd : '#210A14';
  const textCol = /^#[0-9a-f]{3,8}$/i.test(params.textColor) ? params.textColor : '#FFFFFF';

  const lines = wrapLines(params.headline || 'NEW VIDEO', 16, 3);
  let stockBg: Awaited<ReturnType<typeof fetchStockImageBuffer>> = null;
  if (params.visualQuery || params.fallbackQuery) {
    const thumbQueries = buildSearchFallbacks(
      params.visualQuery || '',
      params.headline || '',
      params.fallbackQuery
    );
    for (const q of thumbQueries) {
      stockBg = await fetchStockImageBuffer({
        query: q,
        orientation: 'landscape',
        preferredOrder: params.preferredMediaProviders,
      });
      if (stockBg) break;
    }
  }

  const svg = `
<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="tbg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${bg1}" stop-opacity="${stockBg ? '0.88' : '1'}"/>
      <stop offset="65%" stop-color="${bg2}" stop-opacity="${stockBg ? '0.58' : '1'}"/>
      <stop offset="100%" stop-color="${bg2}" stop-opacity="${stockBg ? '0.32' : '1'}"/>
    </linearGradient>
    <radialGradient id="tglow" cx="85%" cy="28%" r="48%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.48"/>
      <stop offset="100%" stop-color="${accent}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#tbg)"/>
  <rect width="${width}" height="${height}" fill="url(#tglow)"/>
  <rect x="0" y="${height - 16}" width="${width}" height="16" fill="${accent}"/>
  <text x="84" y="170" fill="${accent}" font-family="Noto Sans, Noto Sans Devanagari, DejaVu Sans, sans-serif" font-size="30" font-weight="700">
    ${escapeXml(String(params?.kicker || 'DEEP DIVE').toUpperCase().slice(0, 32))}
  </text>
  ${lines
    .map(
      (line, idx) =>
        `<text x="84" y="${290 + idx * 106}" fill="${textCol}" stroke="rgba(0,0,0,0.75)" stroke-width="8" paint-order="stroke" font-family="Noto Sans, Noto Sans Devanagari, DejaVu Sans, sans-serif" font-size="92" font-weight="800">${escapeXml(line)}</text>`
    )
    .join('\n  ')}
  <text x="84" y="${Math.min(height - 64, 290 + lines.length * 106 + 34)}" fill="rgba(244,245,247,0.9)" font-family="Noto Sans, Noto Sans Devanagari, DejaVu Sans, sans-serif" font-size="34" font-weight="600">
    ${escapeXml(String(params?.subheadline ?? '').slice(0, 56))}
  </text>
</svg>`;

  let outBuf: Buffer;
  let providerUsed: StockMediaProviderId | 'sharp-original' = 'sharp-original';
  if (stockBg) {
    try {
      const base = await sharp(stockBg.buffer)
        .resize(width, height, { fit: 'cover', position: 'center' })
        .png()
        .toBuffer();
      outBuf = await sharp(base)
        .composite([{ input: Buffer.from(svg) }])
        .png()
        .toBuffer();
      providerUsed = stockBg.provider;
    } catch {
      outBuf = await sharp(Buffer.from(svg)).png().toBuffer();
    }
  } else {
    outBuf = await sharp(Buffer.from(svg)).png().toBuffer();
  }

  const thumbnailId = `thm_${crypto.randomBytes(6).toString('hex')}`;
  const filename = `${thumbnailId}.png`;
  const thumbnailPath = resolveSafeMediaPath(filename);
  fs.writeFileSync(thumbnailPath, outBuf);

  return {
    thumbnailId,
    thumbnailUrl: `/api/media/${filename}`,
    thumbnailPath,
    base64: `data:image/png;base64,${outBuf.toString('base64')}`,
    providerUsed,
  };
}
