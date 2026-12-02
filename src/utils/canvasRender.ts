import { VideoFormat } from '../types/studio';

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export interface SceneFrameSpec {
  sceneNumber: number;
  totalScenes: number;
  heading: string;
  onScreenText: string;
  subtitle: string;
  visualCue: string;
  bgImage?: HTMLImageElement | null;
  theme: 'obsidian' | 'crimson-editorial' | 'cobalt-tech' | 'emerald-finance';
  format: VideoFormat;
  bakeSubtitleOnFrame?: boolean;
}

const SCENE_THEMES: Record<
  SceneFrameSpec['theme'],
  { bg1: string; bg2: string; accent: string; grid: string }
> = {
  obsidian: {
    bg1: '#0A0B0E',
    bg2: '#151924',
    accent: '#E11D48',
    grid: 'rgba(255,255,255,0.04)',
  },
  'crimson-editorial': {
    bg1: '#14090D',
    bg2: '#1E1118',
    accent: '#F43F5E',
    grid: 'rgba(244,63,94,0.06)',
  },
  'cobalt-tech': {
    bg1: '#090E1A',
    bg2: '#111C33',
    accent: '#3B82F6',
    grid: 'rgba(59,130,246,0.06)',
  },
  'emerald-finance': {
    bg1: '#081410',
    bg2: '#10241D',
    accent: '#10B981',
    grid: 'rgba(16,185,129,0.06)',
  },
};

export function renderSceneFrameToDataUrl(spec: SceneFrameSpec): string {
  const width = spec.format === '9:16' ? 720 : 1280;
  const height = spec.format === '9:16' ? 1280 : 720;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const palette = SCENE_THEMES[spec.theme] || SCENE_THEMES.obsidian;

  // Base gradient
  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, palette.bg1);
  grad.addColorStop(1, palette.bg2);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Optional user-uploaded visual background with cover crop + readability scrim
  if (spec.bgImage) {
    const imgRatio = spec.bgImage.width / spec.bgImage.height;
    const canvasRatio = width / height;
    let drawW = width;
    let drawH = height;
    let offsetX = 0;
    let offsetY = 0;
    if (imgRatio > canvasRatio) {
      drawW = height * imgRatio;
      offsetX = (width - drawW) / 2;
    } else {
      drawH = width / imgRatio;
      offsetY = (height - drawH) / 2;
    }
    ctx.drawImage(spec.bgImage, offsetX, offsetY, drawW, drawH);

    const scrim = ctx.createLinearGradient(0, 0, 0, height);
    scrim.addColorStop(0, 'rgba(10,11,14,0.45)');
    scrim.addColorStop(0.5, 'rgba(10,11,14,0.62)');
    scrim.addColorStop(1, 'rgba(10,11,14,0.88)');
    ctx.fillStyle = scrim;
    ctx.fillRect(0, 0, width, height);
  } else {
    // Architectural grid & subtle radial focus glow
    ctx.strokeStyle = palette.grid;
    ctx.lineWidth = 1;
    const step = 64;
    for (let x = 0; x < width; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = 0; y < height; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    const rad = ctx.createRadialGradient(
      width * 0.78,
      height * 0.22,
      20,
      width * 0.78,
      height * 0.22,
      Math.max(width, height) * 0.6
    );
    rad.addColorStop(0, `${palette.accent}28`);
    rad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rad;
    ctx.fillRect(0, 0, width, height);
  }

  const padX = spec.format === '9:16' ? 54 : 88;
  const maxTextW = width - padX * 2;

  // Top progress indicator bar
  const barY = spec.format === '9:16' ? 68 : 48;
  const progressRatio = Math.min(1, Math.max(0.05, spec.sceneNumber / Math.max(1, spec.totalScenes)));
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.fillRect(padX, barY, maxTextW, 4);
  ctx.fillStyle = palette.accent;
  ctx.fillRect(padX, barY, maxTextW * progressRatio, 4);

  // Scene index kicker
  ctx.fillStyle = 'rgba(244,245,247,0.65)';
  ctx.font = `600 ${spec.format === '9:16' ? 20 : 18}px "Plus Jakarta Sans", sans-serif`;
  ctx.fillText(
    `SCENE ${String(spec.sceneNumber).padStart(2, '0')} / ${String(spec.totalScenes).padStart(2, '0')}  ·  ${spec.heading}`,
    padX,
    barY + 38
  );

  // Primary focal on-screen kinetic headline
  const headlineText = (spec.onScreenText || spec.heading || '').trim();
  const titleFontSize = spec.format === '9:16' ? 52 : 60;
  ctx.font = `800 ${titleFontSize}px "Plus Jakarta Sans", "DejaVu Sans", sans-serif`;
  ctx.fillStyle = '#FFFFFF';
  const titleLines = wrapCanvasText(ctx, headlineText, maxTextW).slice(0, 4);
  const startY = spec.format === '9:16' ? height * 0.36 : height * 0.38;

  titleLines.forEach((line, idx) => {
    ctx.fillText(line, padX, startY + idx * (titleFontSize * 1.2));
  });

  // Accent horizontal rule under headline
  const ruleY = startY + titleLines.length * (titleFontSize * 1.2) + 12;
  ctx.fillStyle = palette.accent;
  ctx.fillRect(padX, ruleY, 96, 5);

  // Optional baked-in subtitle band (handles Hindi/Marathi Devanagari flawlessly!)
  if (spec.bakeSubtitleOnFrame && spec.subtitle.trim()) {
    const subFontSize = spec.format === '9:16' ? 26 : 26;
    ctx.font = `500 ${subFontSize}px "DM Sans", "DejaVu Sans", sans-serif`;
    const subLines = wrapCanvasText(ctx, spec.subtitle.trim(), maxTextW - 48).slice(0, 3);
    const boxH = subLines.length * (subFontSize * 1.38) + 34;
    const boxY = height - boxH - (spec.format === '9:16' ? 96 : 52);

    ctx.fillStyle = 'rgba(10, 11, 14, 0.84)';
    ctx.fillRect(padX, boxY, maxTextW, boxH);
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.lineWidth = 1;
    ctx.strokeRect(padX, boxY, maxTextW, boxH);

    ctx.fillStyle = '#F8FAFC';
    subLines.forEach((line, i) => {
      ctx.fillText(line, padX + 24, boxY + 42 + i * (subFontSize * 1.38));
    });
  }

  return canvas.toDataURL('image/png');
}

export interface ThumbnailCanvasState {
  headline: string;
  subheadline: string;
  kicker: string;
  bgStart: string;
  bgEnd: string;
  accentColor: string;
  textColor: string;
  layout: 'split-bold' | 'cinematic-center' | 'editorial-bar' | 'comparison-frame';
  fontSize: number;
  imageOpacity: number;
  uploadedImage?: HTMLImageElement | null;
}

export function drawThumbnailToCanvas(
  canvas: HTMLCanvasElement,
  state: ThumbnailCanvasState
): void {
  const width = 1280;
  const height = 720;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Background gradient
  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, state.bgStart || '#0A0B0E');
  grad.addColorStop(1, state.bgEnd || '#1A1F2E');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Uploaded background photo
  if (state.uploadedImage) {
    ctx.save();
    ctx.globalAlpha = Math.max(0.15, Math.min(1, state.imageOpacity));
    const imgRatio = state.uploadedImage.width / state.uploadedImage.height;
    const canvasRatio = width / height;
    let drawW = width;
    let drawH = height;
    let offsetX = 0;
    let offsetY = 0;
    if (imgRatio > canvasRatio) {
      drawW = height * imgRatio;
      offsetX = (width - drawW) / 2;
    } else {
      drawH = width / imgRatio;
      offsetY = (height - drawH) / 2;
    }
    ctx.drawImage(state.uploadedImage, offsetX, offsetY, drawW, drawH);
    ctx.restore();

    // Scrim for legibility
    const scrim =
      state.layout === 'split-bold'
        ? ctx.createLinearGradient(0, 0, width, 0)
        : ctx.createLinearGradient(0, 0, 0, height);
    scrim.addColorStop(0, 'rgba(8,9,12,0.88)');
    scrim.addColorStop(0.55, 'rgba(8,9,12,0.52)');
    scrim.addColorStop(1, 'rgba(8,9,12,0.22)');
    ctx.fillStyle = scrim;
    ctx.fillRect(0, 0, width, height);
  } else {
    // Studio geometric motif
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    for (let x = 0; x < width; x += 80) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = 0; y < height; y += 80) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }
    const glow = ctx.createRadialGradient(width * 0.82, height * 0.3, 40, width * 0.82, height * 0.3, 520);
    glow.addColorStop(0, `${state.accentColor}55`);
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);
  }

  // Layout-specific framing
  const accent = state.accentColor || '#E11D48';
  const textCol = state.textColor || '#FFFFFF';
  const baseFont = Math.max(52, Math.min(130, state.fontSize || 96));

  if (state.layout === 'editorial-bar') {
    ctx.fillStyle = accent;
    ctx.fillRect(0, height - 18, width, 18);
  } else if (state.layout === 'comparison-frame') {
    ctx.strokeStyle = accent;
    ctx.lineWidth = 10;
    ctx.strokeRect(24, 24, width - 48, height - 48);
  }

  const isCentered = state.layout === 'cinematic-center';
  const padX = isCentered ? width / 2 : 84;
  const maxTextW = state.layout === 'split-bold' ? width * 0.62 : width - 168;
  ctx.textAlign = isCentered ? 'center' : 'left';

  // Kicker text
  if (state.kicker.trim()) {
    ctx.font = '700 28px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = accent;
    ctx.fillText(state.kicker.trim().toUpperCase(), padX, isCentered ? 200 : 185);
  }

  // Main Headline with crisp dark stroke shadow for mobile thumbnail legibility
  ctx.font = `800 ${baseFont}px "Plus Jakarta Sans", "DejaVu Sans", sans-serif`;
  const lines = wrapCanvasText(ctx, state.headline || 'YOUR VIDEO TITLE', maxTextW).slice(0, 3);
  const startY = isCentered ? 315 : 295;

  lines.forEach((line, idx) => {
    const y = startY + idx * (baseFont * 1.12);
    ctx.lineWidth = 10;
    ctx.strokeStyle = 'rgba(0,0,0,0.72)';
    ctx.lineJoin = 'round';
    ctx.strokeText(line, padX, y);
    ctx.fillStyle = textCol;
    ctx.fillText(line, padX, y);
  });

  // Subheadline
  if (state.subheadline.trim()) {
    const subY = startY + lines.length * (baseFont * 1.12) + 26;
    ctx.font = '600 34px "DM Sans", "DejaVu Sans", sans-serif';
    ctx.fillStyle = 'rgba(244,245,247,0.88)';
    ctx.fillText(state.subheadline.trim().slice(0, 60), padX, Math.min(height - 72, subY));
  }

  ctx.textAlign = 'left';
}
