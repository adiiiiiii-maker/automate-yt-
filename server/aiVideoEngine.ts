import { GoogleGenAI } from '@google/genai';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  assembleAiVideoClipsWithFFmpeg,
  ensureMediaDir,
  extractVideoThumbnailFrame,
  probeMediaStreams,
  resolveSafeMediaPath,
} from './media.ts';
import { recordServerError } from './monitor.ts';
import {
  addNotification,
  computeContentHash,
  createJobRecord,
  DATA_DIR,
  PIPELINE_STAGES,
  recordDailyUsage,
  updateUserState,
} from './store.ts';
import { generateSeoMetadata } from './gemini.ts';

export type AiVideoProviderId = 'google-veo' | 'replicate' | 'fal';
export type AiVideoResolution = '360p' | '720p' | '1080p';
export type AiVideoAspectRatio = '16:9' | '9:16';

export interface AiVideoModelSpec {
  id: string;
  label: string;
  provider: AiVideoProviderId;
  minDurationSec: number;
  maxDurationSec: number;
  supportedResolutions: AiVideoResolution[];
  supportsContinuityAnchor: boolean;
  pricePerSecUsd: Record<AiVideoResolution, number>;
  avgGenSecondsPerClip: number;
  notes: string;
}

export interface AiVideoProviderStatus {
  id: AiVideoProviderId;
  name: string;
  configured: boolean;
  status: 'ready' | 'not_configured' | 'billing_confirmation_required';
  envVars: string[];
  missingEnvVars: string[];
  models: AiVideoModelSpec[];
  defaultModel: string;
  setupInstructions: string;
}

export interface AiVideoSceneSpec {
  sceneNumber: number;
  heading: string;
  narration: string;
  visualPrompt: string;
  durationSec: number;
}

export interface AiVideoSceneResult extends AiVideoSceneSpec {
  status: 'pending' | 'generating' | 'completed' | 'failed';
  sourceType: 'ai_video';
  attempts: number;
  maxAttempts: number;
  provider: AiVideoProviderId;
  model: string;
  providerLabel: string;
  interactionId?: string;
  externalJobId?: string;
  clipId?: string;
  clipUrl?: string;
  clipSizeBytes?: number;
  actualDurationSec?: number;
  width?: number;
  height?: number;
  startedAt?: string;
  completedAt?: string;
  error?: string;
}

export interface AiVideoCostEstimate {
  provider: AiVideoProviderId;
  providerName: string;
  model: string;
  modelLabel: string;
  resolution: AiVideoResolution;
  aspectRatio: AiVideoAspectRatio;
  sceneCount: number;
  totalDurationSec: number;
  pricePerSecUsd: number;
  estimatedCostUsd: number;
  estimatedGenerationSec: number;
  configured: boolean;
  warning?: string;
  breakdown: Array<{
    sceneNumber: number;
    heading: string;
    durationSec: number;
    estimatedCostUsd: number;
  }>;
}

export interface AiVideoEngineJob {
  id: string;
  uid: string;
  title: string;
  language: 'English' | 'Hindi' | 'Marathi';
  provider: AiVideoProviderId;
  model: string;
  aspectRatio: AiVideoAspectRatio;
  resolution: AiVideoResolution;
  styleBible: string;
  characterBible: string;
  transition: 'fade' | 'wipeleft' | 'slideleft' | 'dissolve' | 'none';
  colorGrade: 'studio' | 'cinematic' | 'vibrant' | 'none';
  bgmPreset: 'none' | 'ambient_pad' | 'lo_fi_pulse' | 'cinematic_drone';
  bgmVolume: number;
  burnSubtitles: boolean;
  audioId?: string;
  isSampleTest: boolean;
  status:
    | 'queued'
    | 'generating_scenes'
    | 'partial_failed'
    | 'assembling'
    | 'completed'
    | 'failed'
    | 'cancelled';
  progressPercent: number;
  statusMessage: string;
  estimatedCostUsd: number;
  actualCostUsd: number;
  anchorInteractionId?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  lastError?: string;
  scenes: AiVideoSceneResult[];
  finalVideo?: {
    videoId: string;
    videoUrl: string;
    srtUrl: string;
    durationSec: number;
    sizeBytes: number;
    width: number;
    height: number;
    thumbnailId?: string;
    thumbnailUrl?: string;
    approvalJobId?: string;
  };
}

export interface AiVideoUserSettings {
  preferredProvider: AiVideoProviderId;
  preferredModel: string;
  defaultResolution: AiVideoResolution;
  defaultClipDurationSec: number;
  enableInAutonomousPipeline: boolean;
  sampleVideoVerifiedAt: string | null;
  sampleVideoVerifiedProvider: AiVideoProviderId | null;
  updatedAt: string;
}

interface PersistedAiVideoState {
  version: number;
  userSettings: Record<string, AiVideoUserSettings>;
  jobs: AiVideoEngineJob[];
}

export const AI_VIDEO_MODELS: AiVideoModelSpec[] = [
  {
    id: 'gemini-omni-1.2-flash',
    label: 'Google Veo / Gemini Omni Flash (gemini-omni-1.2-flash)',
    provider: 'google-veo',
    minDurationSec: 3,
    maxDurationSec: 15,
    supportedResolutions: ['360p', '720p', '1080p'],
    supportsContinuityAnchor: true,
    pricePerSecUsd: { '360p': 0.08, '720p': 0.15, '1080p': 0.25 },
    avgGenSecondsPerClip: 55,
    notes:
      'Official Google Interactions API Text-to-Video model supporting 3s–15s clips and multi-scene continuity via previous_interaction_id. Requires a billing-enabled Google AI key.',
  },
  {
    id: 'google/veo-2',
    label: 'Replicate — Google Veo 2 (google/veo-2)',
    provider: 'replicate',
    minDurationSec: 5,
    maxDurationSec: 8,
    supportedResolutions: ['720p'],
    supportsContinuityAnchor: false,
    pricePerSecUsd: { '360p': 0.5, '720p': 0.5, '1080p': 0.5 },
    avgGenSecondsPerClip: 90,
    notes: 'Cinematic Veo 2 generation via official Replicate Predictions API (requires REPLICATE_API_TOKEN).',
  },
  {
    id: 'minimax/video-01',
    label: 'Replicate — Minimax Video-01 (Hailuo)',
    provider: 'replicate',
    minDurationSec: 5,
    maxDurationSec: 6,
    supportedResolutions: ['720p'],
    supportsContinuityAnchor: false,
    pricePerSecUsd: { '360p': 0.08, '720p': 0.08, '1080p': 0.08 },
    avgGenSecondsPerClip: 75,
    notes: 'Cost-effective 720p motion generation via official Replicate API (requires REPLICATE_API_TOKEN).',
  },
  {
    id: 'fal-ai/veo2',
    label: 'fal.ai — Google Veo 2 (fal-ai/veo2)',
    provider: 'fal',
    minDurationSec: 5,
    maxDurationSec: 8,
    supportedResolutions: ['720p'],
    supportsContinuityAnchor: false,
    pricePerSecUsd: { '360p': 0.5, '720p': 0.5, '1080p': 0.5 },
    avgGenSecondsPerClip: 85,
    notes: 'High-fidelity Veo 2 via official fal.ai Queue API (requires FAL_KEY).',
  },
  {
    id: 'fal-ai/kling-video/v2/master/text-to-video',
    label: 'fal.ai — Kling v2 Master Text-to-Video',
    provider: 'fal',
    minDurationSec: 5,
    maxDurationSec: 10,
    supportedResolutions: ['720p', '1080p'],
    supportsContinuityAnchor: false,
    pricePerSecUsd: { '360p': 0.14, '720p': 0.14, '1080p': 0.22 },
    avgGenSecondsPerClip: 80,
    notes: 'Smooth cinematic motion via official fal.ai Queue API (requires FAL_KEY).',
  },
];

const AI_VIDEO_STATE_FILE = path.resolve(DATA_DIR, 'ai-video-engine.json');
const AI_VIDEO_BACKUP_FILE = path.resolve(DATA_DIR, 'ai-video-engine.json.bak');
const SCENE_TIMEOUT_MS = 300_000;
const MAX_SCENE_RETRIES = 2;

let cachedAiVideoState: PersistedAiVideoState | null = null;
const activeAiVideoJobs = new Set<string>();
const cancelledAiVideoJobs = new Set<string>();

function ensureAiVideoDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
}

function loadAiVideoState(): PersistedAiVideoState {
  if (cachedAiVideoState) return cachedAiVideoState;
  ensureAiVideoDataDir();
  for (const candidate of [AI_VIDEO_STATE_FILE, AI_VIDEO_BACKUP_FILE]) {
    if (!fs.existsSync(candidate)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(candidate, 'utf-8')) as PersistedAiVideoState;
      cachedAiVideoState = {
        version: parsed.version || 1,
        userSettings: parsed.userSettings || {},
        jobs: Array.isArray(parsed.jobs) ? parsed.jobs : [],
      };
      return cachedAiVideoState;
    } catch (err) {
      recordServerError('aiVideo:loadState', err, { context: { file: path.basename(candidate) } });
    }
  }
  cachedAiVideoState = { version: 1, userSettings: {}, jobs: [] };
  return cachedAiVideoState;
}

function saveAiVideoState(): void {
  ensureAiVideoDataDir();
  const state = loadAiVideoState();
  const tmpFile = `${AI_VIDEO_STATE_FILE}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), { mode: 0o600 });
  if (fs.existsSync(AI_VIDEO_STATE_FILE)) {
    try {
      fs.copyFileSync(AI_VIDEO_STATE_FILE, AI_VIDEO_BACKUP_FILE);
    } catch {
      // Non-fatal backup failure
    }
  }
  fs.renameSync(tmpFile, AI_VIDEO_STATE_FILE);
}

export function listProtectedAiVideoMediaFilenames(): Set<string> {
  const protectedSet = new Set<string>();
  const state = loadAiVideoState();
  for (const job of state.jobs) {
    if (job.status === 'cancelled') continue;
    for (const sc of job.scenes) {
      if (sc.clipId) protectedSet.add(`${sc.clipId}.mp4`);
    }
    if (job.finalVideo?.videoId) {
      protectedSet.add(`${job.finalVideo.videoId}.mp4`);
      protectedSet.add(`${job.finalVideo.videoId}.srt`);
    }
    if (job.finalVideo?.thumbnailId) {
      protectedSet.add(`${job.finalVideo.thumbnailId}.png`);
    }
  }
  return protectedSet;
}

function getGoogleVeoApiKey(): string | null {
  const dedicated = process.env.VEO_API_KEY?.trim();
  if (dedicated && dedicated !== 'MY_VEO_API_KEY') return dedicated;
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const veoEnabled = process.env.GOOGLE_VEO_ENABLED?.trim().toLowerCase() === 'true';
  if (veoEnabled && geminiKey && geminiKey !== 'MY_GEMINI_API_KEY') {
    return geminiKey;
  }
  return null;
}

function getReplicateToken(): string | null {
  const token = process.env.REPLICATE_API_TOKEN?.trim();
  return token && token !== 'MY_REPLICATE_API_TOKEN' ? token : null;
}

function getFalKey(): string | null {
  const key = process.env.FAL_KEY?.trim();
  return key && key !== 'MY_FAL_KEY' ? key : null;
}

export function getAiVideoProvidersStatus(): {
  providers: AiVideoProviderStatus[];
  anyProviderConfigured: boolean;
  defaultConfiguredProvider: AiVideoProviderId | null;
} {
  const geminiPresent = Boolean(
    process.env.GEMINI_API_KEY?.trim() && process.env.GEMINI_API_KEY?.trim() !== 'MY_GEMINI_API_KEY'
  );
  const veoReady = Boolean(getGoogleVeoApiKey());
  const replicateReady = Boolean(getReplicateToken());
  const falReady = Boolean(getFalKey());

  const veoModels = AI_VIDEO_MODELS.filter((m) => m.provider === 'google-veo');
  const repModels = AI_VIDEO_MODELS.filter((m) => m.provider === 'replicate');
  const falModels = AI_VIDEO_MODELS.filter((m) => m.provider === 'fal');

  const providers: AiVideoProviderStatus[] = [
    {
      id: 'google-veo',
      name: 'Google Veo / Gemini Omni Flash',
      configured: veoReady,
      status: veoReady
        ? 'ready'
        : geminiPresent
        ? 'billing_confirmation_required'
        : 'not_configured',
      envVars: ['VEO_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_VEO_ENABLED'],
      missingEnvVars: veoReady
        ? []
        : geminiPresent
        ? ['GOOGLE_VEO_ENABLED=true (with billing-enabled GEMINI_API_KEY) or VEO_API_KEY']
        : ['VEO_API_KEY (or paid GEMINI_API_KEY + GOOGLE_VEO_ENABLED=true)'],
      models: veoModels,
      defaultModel: 'gemini-omni-1.2-flash',
      setupInstructions:
        'Attach a billing-enabled Gemini API key in Settings > Secrets and set GOOGLE_VEO_ENABLED="true" (or set a dedicated paid VEO_API_KEY secret). Free-tier Gemini keys cannot run Veo / Omni Flash video generation.',
    },
    {
      id: 'replicate',
      name: 'Replicate Text-to-Video (Veo 2 / Minimax)',
      configured: replicateReady,
      status: replicateReady ? 'ready' : 'not_configured',
      envVars: ['REPLICATE_API_TOKEN'],
      missingEnvVars: replicateReady ? [] : ['REPLICATE_API_TOKEN'],
      models: repModels,
      defaultModel: 'minimax/video-01',
      setupInstructions:
        'Add REPLICATE_API_TOKEN in server environment Secrets to run official Veo 2 or Minimax Video-01 text-to-video generation.',
    },
    {
      id: 'fal',
      name: 'fal.ai Text-to-Video (Veo 2 / Kling v2)',
      configured: falReady,
      status: falReady ? 'ready' : 'not_configured',
      envVars: ['FAL_KEY'],
      missingEnvVars: falReady ? [] : ['FAL_KEY'],
      models: falModels,
      defaultModel: 'fal-ai/kling-video/v2/master/text-to-video',
      setupInstructions:
        'Add FAL_KEY in server environment Secrets to run official Veo 2 or Kling v2 text-to-video generation.',
    },
  ];

  const firstConfigured = providers.find((p) => p.configured)?.id || null;
  return {
    providers,
    anyProviderConfigured: Boolean(firstConfigured),
    defaultConfiguredProvider: firstConfigured,
  };
}

export function getModelSpec(provider: AiVideoProviderId, modelId?: string): AiVideoModelSpec {
  const byProvider = AI_VIDEO_MODELS.filter((m) => m.provider === provider);
  const exact = modelId ? byProvider.find((m) => m.id === modelId) : undefined;
  return exact || byProvider[0] || AI_VIDEO_MODELS[0];
}

export function getOrCreateAiVideoUserSettings(uid: string): AiVideoUserSettings {
  const state = loadAiVideoState();
  if (!state.userSettings[uid]) {
    const status = getAiVideoProvidersStatus();
    const provider = status.defaultConfiguredProvider || 'google-veo';
    const model = getModelSpec(provider).id;
    state.userSettings[uid] = {
      preferredProvider: provider,
      preferredModel: model,
      defaultResolution: '720p',
      defaultClipDurationSec: 5,
      enableInAutonomousPipeline: false,
      sampleVideoVerifiedAt: null,
      sampleVideoVerifiedProvider: null,
      updatedAt: new Date().toISOString(),
    };
    saveAiVideoState();
  }
  return state.userSettings[uid];
}

export function updateAiVideoUserSettings(
  uid: string,
  patch: Partial<AiVideoUserSettings>
): AiVideoUserSettings {
  const current = getOrCreateAiVideoUserSettings(uid);
  const allowedProviders: AiVideoProviderId[] = ['google-veo', 'replicate', 'fal'];
  if (patch.preferredProvider && allowedProviders.includes(patch.preferredProvider)) {
    current.preferredProvider = patch.preferredProvider;
    const validModel = AI_VIDEO_MODELS.find(
      (m) => m.provider === patch.preferredProvider && m.id === (patch.preferredModel || current.preferredModel)
    );
    current.preferredModel = validModel ? validModel.id : getModelSpec(patch.preferredProvider).id;
  } else if (patch.preferredModel) {
    const validModel = AI_VIDEO_MODELS.find(
      (m) => m.provider === current.preferredProvider && m.id === patch.preferredModel
    );
    if (validModel) current.preferredModel = validModel.id;
  }

  if (patch.defaultResolution && ['360p', '720p', '1080p'].includes(patch.defaultResolution)) {
    current.defaultResolution = patch.defaultResolution;
  }
  if (typeof patch.defaultClipDurationSec === 'number') {
    current.defaultClipDurationSec = Math.max(3, Math.min(15, Math.round(patch.defaultClipDurationSec)));
  }
  if (typeof patch.enableInAutonomousPipeline === 'boolean') {
    if (patch.enableInAutonomousPipeline && !current.sampleVideoVerifiedAt) {
      throw new Error(
        'Test and verify at least one short sample AI video before enabling the Real AI Video Engine in the full autonomous pipeline.'
      );
    }
    current.enableInAutonomousPipeline = patch.enableInAutonomousPipeline;
  }
  current.updatedAt = new Date().toISOString();
  saveAiVideoState();
  return { ...current };
}

export function estimateAiVideoCost(params: {
  provider: AiVideoProviderId;
  model?: string;
  resolution?: AiVideoResolution;
  aspectRatio?: AiVideoAspectRatio;
  scenes: Array<{ sceneNumber?: number; heading?: string; durationSec?: number }>;
}): AiVideoCostEstimate {
  const status = getAiVideoProvidersStatus();
  const providerInfo = status.providers.find((p) => p.id === params.provider) || status.providers[0];
  const spec = getModelSpec(providerInfo.id, params.model);
  const resolution: AiVideoResolution =
    params.resolution && spec.supportedResolutions.includes(params.resolution)
      ? params.resolution
      : spec.supportedResolutions[0];
  const aspectRatio: AiVideoAspectRatio = params.aspectRatio === '9:16' ? '9:16' : '16:9';
  const rate = spec.pricePerSecUsd[resolution] ?? 0.15;

  const breakdown = params.scenes.map((sc, idx) => {
    const clampedDur = Math.max(
      spec.minDurationSec,
      Math.min(spec.maxDurationSec, Math.round(Number(sc.durationSec) || 5))
    );
    return {
      sceneNumber: sc.sceneNumber || idx + 1,
      heading: (sc.heading || `Scene ${idx + 1}`).slice(0, 80),
      durationSec: clampedDur,
      estimatedCostUsd: Number((clampedDur * rate).toFixed(2)),
    };
  });

  const totalDurationSec = breakdown.reduce((sum, b) => sum + b.durationSec, 0);
  const estimatedCostUsd = Number(breakdown.reduce((sum, b) => sum + b.estimatedCostUsd, 0).toFixed(2));
  const estimatedGenerationSec = breakdown.length * spec.avgGenSecondsPerClip;

  return {
    provider: providerInfo.id,
    providerName: providerInfo.name,
    model: spec.id,
    modelLabel: spec.label,
    resolution,
    aspectRatio,
    sceneCount: breakdown.length,
    totalDurationSec,
    pricePerSecUsd: rate,
    estimatedCostUsd,
    estimatedGenerationSec,
    configured: providerInfo.configured,
    warning: providerInfo.configured
      ? undefined
      : `${providerInfo.name} is not configured on the server. Missing: ${providerInfo.missingEnvVars.join(', ')}.`,
    breakdown,
  };
}

function buildConsistentScenePrompt(params: {
  scene: AiVideoSceneSpec;
  totalScenes: number;
  styleBible: string;
  characterBible: string;
  aspectRatio: AiVideoAspectRatio;
}): string {
  const parts = [
    `Cinematic real moving video shot (Scene ${params.scene.sceneNumber} of ${params.totalScenes}, ${params.aspectRatio} framing).`,
    params.styleBible.trim()
      ? `Consistent Visual Style Bible: ${params.styleBible.trim()}.`
      : 'Visual Style: Naturalistic cinematic cinematography, smooth camera movement, crisp depth of field, rich realistic lighting.',
    params.characterBible.trim()
      ? `Recurring Character & Subject Consistency: ${params.characterBible.trim()}. Maintain identical facial features, wardrobe, and environment continuity.`
      : '',
    `Scene Action & Visual Direction: ${params.scene.visualPrompt.trim()}.`,
    params.scene.narration.trim()
      ? `Context matching spoken narration: "${params.scene.narration.trim().slice(0, 220)}".`
      : '',
    'Requirements: Authentic fluid physical motion, natural camera movement, zero watermarks, zero baked-in text overlays, zero slideshow cuts.',
  ];
  return parts.filter(Boolean).join(' ');
}

function isRetryableVideoProviderError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  if (
    msg.includes('not configured') ||
    msg.includes('api_key_invalid') ||
    msg.includes('permission_denied') ||
    msg.includes('unauthorized') ||
    msg.includes('401') ||
    msg.includes('403') ||
    msg.includes('safety') ||
    msg.includes('policy') ||
    msg.includes('billing')
  ) {
    return false;
  }
  return (
    msg.includes('429') ||
    msg.includes('500') ||
    msg.includes('502') ||
    msg.includes('503') ||
    msg.includes('504') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('econnreset') ||
    msg.includes('fetch failed')
  );
}

async function downloadVerifiedVideoBuffer(url: string, headers?: Record<string, string>): Promise<Buffer> {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:') {
    throw new Error('Refused non-HTTPS video download URL from provider.');
  }
  const resp = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(90_000),
  });
  if (!resp.ok) {
    throw new Error(`Failed to download generated video clip (HTTP ${resp.status}).`);
  }
  const arrayBuf = await resp.arrayBuffer();
  const buf = Buffer.from(arrayBuf);
  if (buf.length < 15_000) {
    throw new Error(`Provider returned an invalid or empty video payload (${buf.length} bytes).`);
  }
  return buf;
}

async function generateClipWithGoogleVeo(params: {
  prompt: string;
  aspectRatio: AiVideoAspectRatio;
  durationSec: number;
  resolution: AiVideoResolution;
  previousInteractionId?: string;
}): Promise<{ buffer: Buffer; interactionId?: string }> {
  const apiKey = getGoogleVeoApiKey();
  if (!apiKey) {
    throw new Error(
      'Google Veo / Gemini Omni Flash is not configured. Add a billing-enabled GEMINI_API_KEY + GOOGLE_VEO_ENABLED="true" (or VEO_API_KEY) in server Secrets.'
    );
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const clampedDuration = Math.max(3, Math.min(15, Math.round(params.durationSec)));
  const requestPayload: Record<string, unknown> = {
    model: 'gemini-omni-1.2-flash',
    input: params.prompt,
    background: false,
    store: true,
    stream: false,
    response_format: {
      type: 'video',
      aspect_ratio: params.aspectRatio,
      duration: `${clampedDuration}s`,
      resolution: params.resolution,
    },
  };
  if (params.previousInteractionId) {
    requestPayload.previous_interaction_id = params.previousInteractionId;
  }

  const interaction = await (ai.interactions.create as unknown as (
    body: Record<string, unknown>,
    options?: { timeout?: number }
  ) => Promise<{
    id?: string;
    output_video?: { data?: string; uri?: string; mime_type?: string } | null;
  }>)(requestPayload, { timeout: SCENE_TIMEOUT_MS });

  const videoPart = interaction.output_video;
  if (videoPart?.data) {
    const buffer = Buffer.from(videoPart.data, 'base64');
    if (buffer.length < 15_000) {
      throw new Error('Google Veo returned an unexpectedly small video buffer.');
    }
    return { buffer, interactionId: interaction.id };
  }

  if (videoPart?.uri) {
    const downloadUrl = videoPart.uri.includes('?')
      ? `${videoPart.uri}&key=${encodeURIComponent(apiKey)}`
      : `${videoPart.uri}?key=${encodeURIComponent(apiKey)}`;
    const buffer = await downloadVerifiedVideoBuffer(downloadUrl);
    return { buffer, interactionId: interaction.id };
  }

  throw new Error('Google Veo completed without returning a playable MP4 video clip.');
}

async function generateClipWithReplicate(params: {
  model: string;
  prompt: string;
  aspectRatio: AiVideoAspectRatio;
  durationSec: number;
}): Promise<{ buffer: Buffer; externalJobId: string }> {
  const token = getReplicateToken();
  if (!token) {
    throw new Error('Replicate is not configured. Add REPLICATE_API_TOKEN in server Secrets.');
  }

  const modelParts = params.model.split('/');
  if (modelParts.length !== 2) {
    throw new Error(`Invalid Replicate model identifier: ${params.model}`);
  }

  const inputPayload: Record<string, unknown> = { prompt: params.prompt };
  if (params.model === 'google/veo-2') {
    inputPayload.aspect_ratio = params.aspectRatio;
    inputPayload.duration = Math.max(5, Math.min(8, Math.round(params.durationSec)));
  } else {
    inputPayload.prompt_optimizer = true;
  }

  const createResp = await fetch(
    `https://api.replicate.com/v1/models/${encodeURIComponent(modelParts[0])}/${encodeURIComponent(modelParts[1])}/predictions`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ input: inputPayload }),
      signal: AbortSignal.timeout(30_000),
    }
  );
  const created = (await createResp.json().catch(() => ({}))) as {
    id?: string;
    status?: string;
    output?: string | string[];
    error?: string;
    detail?: string;
    urls?: { get?: string };
  };
  if (!createResp.ok || !created.id) {
    throw new Error(created.detail || created.error || `Replicate API error (HTTP ${createResp.status}).`);
  }

  const pollUrl = created.urls?.get || `https://api.replicate.com/v1/predictions/${created.id}`;
  const deadline = Date.now() + SCENE_TIMEOUT_MS;
  let current = created;

  while (Date.now() < deadline) {
    if (current.status === 'succeeded') {
      const outUrl = Array.isArray(current.output) ? current.output[0] : current.output;
      if (!outUrl || typeof outUrl !== 'string') {
        throw new Error('Replicate prediction succeeded without a video URL.');
      }
      const buffer = await downloadVerifiedVideoBuffer(outUrl);
      return { buffer, externalJobId: created.id };
    }
    if (current.status === 'failed' || current.status === 'canceled') {
      throw new Error(current.error || `Replicate prediction ${current.status}.`);
    }
    await new Promise((r) => setTimeout(r, 5000));
    const pollResp = await fetch(pollUrl, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(20_000),
    });
    if (!pollResp.ok) {
      throw new Error(`Replicate status poll failed (HTTP ${pollResp.status}).`);
    }
    current = (await pollResp.json()) as typeof created;
  }

  throw new Error(`Replicate video generation timed out after ${Math.round(SCENE_TIMEOUT_MS / 1000)}s.`);
}

async function generateClipWithFal(params: {
  model: string;
  prompt: string;
  aspectRatio: AiVideoAspectRatio;
  durationSec: number;
}): Promise<{ buffer: Buffer; externalJobId: string }> {
  const falKey = getFalKey();
  if (!falKey) {
    throw new Error('fal.ai is not configured. Add FAL_KEY in server Secrets.');
  }

  const inputPayload: Record<string, unknown> = {
    prompt: params.prompt,
    aspect_ratio: params.aspectRatio,
    duration: params.model.includes('kling')
      ? params.durationSec >= 8
        ? '10'
        : '5'
      : `${Math.max(5, Math.min(8, Math.round(params.durationSec)))}s`,
  };

  const submitResp = await fetch(`https://queue.fal.run/${params.model}`, {
    method: 'POST',
    headers: {
      Authorization: `Key ${falKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(inputPayload),
    signal: AbortSignal.timeout(30_000),
  });
  const queued = (await submitResp.json().catch(() => ({}))) as {
    request_id?: string;
    status_url?: string;
    response_url?: string;
    detail?: string;
    error?: string;
  };
  if (!submitResp.ok || !queued.request_id || !queued.status_url || !queued.response_url) {
    throw new Error(queued.detail || queued.error || `fal.ai queue error (HTTP ${submitResp.status}).`);
  }

  const deadline = Date.now() + SCENE_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 5000));
    const statusResp = await fetch(queued.status_url, {
      headers: { Authorization: `Key ${falKey}` },
      signal: AbortSignal.timeout(20_000),
    });
    const statusData = (await statusResp.json().catch(() => ({}))) as {
      status?: string;
      error?: string;
    };
    if (statusData.status === 'COMPLETED') {
      const resultResp = await fetch(queued.response_url, {
        headers: { Authorization: `Key ${falKey}` },
        signal: AbortSignal.timeout(30_000),
      });
      const resultData = (await resultResp.json().catch(() => ({}))) as {
        video?: { url?: string };
      };
      const videoUrl = resultData.video?.url;
      if (!videoUrl) {
        throw new Error('fal.ai job completed without returning a video URL.');
      }
      const buffer = await downloadVerifiedVideoBuffer(videoUrl);
      return { buffer, externalJobId: queued.request_id };
    }
    if (statusData.status === 'FAILED') {
      throw new Error(statusData.error || 'fal.ai video generation failed.');
    }
  }

  throw new Error(`fal.ai video generation timed out after ${Math.round(SCENE_TIMEOUT_MS / 1000)}s.`);
}

async function persistAndValidateClip(buffer: Buffer): Promise<{
  clipId: string;
  clipUrl: string;
  clipPath: string;
  sizeBytes: number;
  actualDurationSec: number;
  width: number;
  height: number;
}> {
  ensureMediaDir();
  const clipId = `ai_clip_${crypto.randomBytes(7).toString('hex')}`;
  const filename = `${clipId}.mp4`;
  const clipPath = resolveSafeMediaPath(filename);
  fs.writeFileSync(clipPath, buffer);

  const probe = await probeMediaStreams(clipPath);
  if (!probe.valid || !probe.hasVideo || probe.durationSec < 1) {
    fs.rmSync(clipPath, { force: true });
    throw new Error(
      `Generated clip failed FFmpeg stream validation (valid=${probe.valid}, hasVideo=${probe.hasVideo}, duration=${probe.durationSec}s).`
    );
  }

  const stat = fs.statSync(clipPath);
  return {
    clipId,
    clipUrl: `/api/media/${filename}`,
    clipPath,
    sizeBytes: stat.size,
    actualDurationSec: probe.durationSec,
    width: probe.width,
    height: probe.height,
  };
}

function mutateAiVideoJob(jobId: string, updater: (job: AiVideoEngineJob) => void): AiVideoEngineJob | undefined {
  const state = loadAiVideoState();
  const job = state.jobs.find((j) => j.id === jobId);
  if (!job) return undefined;
  updater(job);
  job.updatedAt = new Date().toISOString();
  saveAiVideoState();
  return job;
}

function recalculateJobProgress(job: AiVideoEngineJob): number {
  const total = Math.max(1, job.scenes.length);
  let score = 0;
  for (const sc of job.scenes) {
    if (sc.status === 'completed') score += 1;
    else if (sc.status === 'generating') score += 0.35;
  }
  const sceneShare = (score / total) * 85;
  if (job.status === 'completed') return 100;
  if (job.status === 'assembling') return 92;
  return Math.min(85, Math.round(sceneShare));
}

async function generateSingleSceneWithRetries(jobId: string, sceneIndex: number): Promise<boolean> {
  const job = getAiVideoJobById(jobId);
  if (!job) return false;
  const scene = job.scenes[sceneIndex];
  if (!scene) return false;

  const fullPrompt = buildConsistentScenePrompt({
    scene,
    totalScenes: job.scenes.length,
    styleBible: job.styleBible,
    characterBible: job.characterBible,
    aspectRatio: job.aspectRatio,
  });

  const spec = getModelSpec(job.provider, job.model);
  const pricePerSec = spec.pricePerSecUsd[job.resolution] ?? 0.15;

  for (let attempt = 1; attempt <= MAX_SCENE_RETRIES; attempt++) {
    if (cancelledAiVideoJobs.has(jobId)) {
      return false;
    }

    mutateAiVideoJob(jobId, (j) => {
      const s = j.scenes[sceneIndex];
      s.status = 'generating';
      s.attempts += 1;
      s.startedAt = new Date().toISOString();
      s.error = undefined;
      j.statusMessage = `Generating AI video clip for Scene ${s.sceneNumber}/${j.scenes.length} (attempt ${attempt}/${MAX_SCENE_RETRIES})...`;
      j.progressPercent = recalculateJobProgress(j);
    });

    try {
      let clipBuffer: Buffer;
      let interactionId: string | undefined;
      let externalJobId: string | undefined;

      if (job.provider === 'google-veo') {
        const res = await generateClipWithGoogleVeo({
          prompt: fullPrompt,
          aspectRatio: job.aspectRatio,
          durationSec: scene.durationSec,
          resolution: job.resolution,
          previousInteractionId: sceneIndex > 0 ? job.anchorInteractionId : undefined,
        });
        clipBuffer = res.buffer;
        interactionId = res.interactionId;
      } else if (job.provider === 'replicate') {
        const res = await generateClipWithReplicate({
          model: job.model,
          prompt: fullPrompt,
          aspectRatio: job.aspectRatio,
          durationSec: scene.durationSec,
        });
        clipBuffer = res.buffer;
        externalJobId = res.externalJobId;
      } else {
        const res = await generateClipWithFal({
          model: job.model,
          prompt: fullPrompt,
          aspectRatio: job.aspectRatio,
          durationSec: scene.durationSec,
        });
        clipBuffer = res.buffer;
        externalJobId = res.externalJobId;
      }

      const saved = await persistAndValidateClip(clipBuffer);
      const sceneCost = Number((scene.durationSec * pricePerSec).toFixed(2));

      mutateAiVideoJob(jobId, (j) => {
        const s = j.scenes[sceneIndex];
        s.status = 'completed';
        s.clipId = saved.clipId;
        s.clipUrl = saved.clipUrl;
        s.clipSizeBytes = saved.sizeBytes;
        s.actualDurationSec = saved.actualDurationSec;
        s.width = saved.width;
        s.height = saved.height;
        s.interactionId = interactionId;
        s.externalJobId = externalJobId;
        s.completedAt = new Date().toISOString();
        s.error = undefined;
        if (sceneIndex === 0 && interactionId && !j.anchorInteractionId) {
          j.anchorInteractionId = interactionId;
        }
        j.actualCostUsd = Number((j.actualCostUsd + sceneCost).toFixed(2));
        j.progressPercent = recalculateJobProgress(j);
      });

      recordDailyUsage(job.uid, { estimatedCostUsd: sceneCost });
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const canRetry = attempt < MAX_SCENE_RETRIES && isRetryableVideoProviderError(err);
      if (canRetry) {
        const delayMs = attempt * 4000;
        mutateAiVideoJob(jobId, (j) => {
          j.statusMessage = `Scene ${scene.sceneNumber} transient error (${msg.slice(0, 80)}). Retrying in ${delayMs / 1000}s...`;
        });
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }

      // STRICT RULE: NEVER silently substitute stock photos or Ken Burns stills when AI video fails!
      mutateAiVideoJob(jobId, (j) => {
        const s = j.scenes[sceneIndex];
        s.status = 'failed';
        s.error = msg;
        j.lastError = `Scene ${s.sceneNumber}: ${msg}`;
        j.progressPercent = recalculateJobProgress(j);
      });
      recordServerError('aiVideo:scene', err, {
        context: { jobId, sceneNumber: scene.sceneNumber, provider: job.provider },
      });
      return false;
    }
  }
  return false;
}

export async function runAiVideoJobAssembly(jobId: string): Promise<AiVideoEngineJob> {
  const job = getAiVideoJobById(jobId);
  if (!job) throw new Error('AI Video job not found.');

  const incomplete = job.scenes.filter((s) => s.status !== 'completed' || !s.clipId);
  if (incomplete.length > 0) {
    throw new Error(
      `Cannot assemble final MP4: ${incomplete.length} scene(s) have not completed AI video generation (${incomplete.map((s) => `Scene ${s.sceneNumber}`).join(', ')}). Retry failed scenes first — stock substitution is disabled.`
    );
  }

  mutateAiVideoJob(jobId, (j) => {
    j.status = 'assembling';
    j.progressPercent = 90;
    j.statusMessage = 'Editing & assembling genuine AI video clips with FFmpeg (transitions, audio sync, subtitles)...';
  });

  try {
    const assembled = await assembleAiVideoClipsWithFFmpeg({
      clips: job.scenes.map((sc) => ({
        clipPath: resolveSafeMediaPath(`${sc.clipId}.mp4`),
        durationSec: sc.actualDurationSec || sc.durationSec,
        subtitle: sc.narration,
      })),
      format: job.aspectRatio,
      transition: job.transition,
      burnSubtitles: job.burnSubtitles,
      audioId: job.audioId,
      bgmPreset: job.bgmPreset,
      bgmVolume: job.bgmVolume,
      colorGrade: job.colorGrade,
    });

    const thumb = await extractVideoThumbnailFrame(resolveSafeMediaPath(`${assembled.videoId}.mp4`)).catch(
      () => null
    );

    const finished = mutateAiVideoJob(jobId, (j) => {
      j.status = 'completed';
      j.progressPercent = 100;
      j.completedAt = new Date().toISOString();
      j.statusMessage = `Assembled ${j.scenes.length} genuine AI video scene(s) (${assembled.durationSec}s · ${(assembled.sizeBytes / (1024 * 1024)).toFixed(2)} MB).`;
      j.finalVideo = {
        videoId: assembled.videoId,
        videoUrl: assembled.videoUrl,
        srtUrl: assembled.srtUrl,
        durationSec: assembled.durationSec,
        sizeBytes: assembled.sizeBytes,
        width: assembled.width,
        height: assembled.height,
        thumbnailId: thumb?.thumbnailId,
        thumbnailUrl: thumb?.thumbnailUrl,
      };
    })!;

    const userCfg = getOrCreateAiVideoUserSettings(job.uid);
    userCfg.sampleVideoVerifiedAt = new Date().toISOString();
    userCfg.sampleVideoVerifiedProvider = job.provider;
    userCfg.updatedAt = new Date().toISOString();
    saveAiVideoState();

    recordDailyUsage(job.uid, { videosRendered: 1 });
    addNotification(job.uid, {
      jobId: job.id,
      severity: 'success',
      title: job.isSampleTest ? 'AI Sample Video Verified' : 'Real AI Video Ready',
      message: `"${job.title}" (${assembled.durationSec}s) generated using ${job.provider} (${job.model}) and edited via FFmpeg.`,
    });

    return finished;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    mutateAiVideoJob(jobId, (j) => {
      j.status = 'failed';
      j.lastError = `FFmpeg assembly failed: ${msg}`;
      j.statusMessage = j.lastError;
    });
    recordServerError('aiVideo:assembly', err, { context: { jobId } });
    throw err;
  }
}

async function executeAiVideoJob(jobId: string, onlySceneNumbers?: number[]): Promise<void> {
  if (activeAiVideoJobs.has(jobId)) return;
  activeAiVideoJobs.add(jobId);
  cancelledAiVideoJobs.delete(jobId);

  try {
    const job = getAiVideoJobById(jobId);
    if (!job) return;

    mutateAiVideoJob(jobId, (j) => {
      j.status = 'generating_scenes';
      j.lastError = undefined;
      j.statusMessage = 'Starting Real AI Video generation...';
    });

    let failedCount = 0;
    for (let i = 0; i < job.scenes.length; i++) {
      if (cancelledAiVideoJobs.has(jobId)) {
        mutateAiVideoJob(jobId, (j) => {
          j.status = 'cancelled';
          j.statusMessage = 'Cancelled by creator.';
        });
        return;
      }

      const sc = getAiVideoJobById(jobId)!.scenes[i];
      if (onlySceneNumbers && !onlySceneNumbers.includes(sc.sceneNumber)) {
        continue;
      }
      if (sc.status === 'completed' && sc.clipId) {
        continue;
      }

      const ok = await generateSingleSceneWithRetries(jobId, i);
      if (!ok) failedCount += 1;
    }

    const latest = getAiVideoJobById(jobId)!;
    const stillFailed = latest.scenes.filter((s) => s.status !== 'completed');
    if (stillFailed.length > 0) {
      const anySucceeded = latest.scenes.some((s) => s.status === 'completed');
      mutateAiVideoJob(jobId, (j) => {
        j.status = anySucceeded ? 'partial_failed' : 'failed';
        j.statusMessage = `${stillFailed.length} of ${j.scenes.length} scene(s) failed AI generation. Retry failed scenes individually — no stock photos were substituted.`;
      });
      return;
    }

    if (failedCount === 0) {
      await runAiVideoJobAssembly(jobId);
    }
  } finally {
    activeAiVideoJobs.delete(jobId);
  }
}

export function listAiVideoJobsForUser(uid: string, limit = 25): AiVideoEngineJob[] {
  return loadAiVideoState()
    .jobs.filter((j) => j.uid === uid)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, limit);
}

export function getAiVideoJobById(jobId: string): AiVideoEngineJob | undefined {
  return loadAiVideoState().jobs.find((j) => j.id === jobId);
}

export function createAndStartAiVideoJob(params: {
  uid: string;
  title: string;
  language: 'English' | 'Hindi' | 'Marathi';
  provider: AiVideoProviderId;
  model?: string;
  aspectRatio: AiVideoAspectRatio;
  resolution: AiVideoResolution;
  styleBible: string;
  characterBible: string;
  transition?: 'fade' | 'wipeleft' | 'slideleft' | 'dissolve' | 'none';
  colorGrade?: 'studio' | 'cinematic' | 'vibrant' | 'none';
  bgmPreset?: 'none' | 'ambient_pad' | 'lo_fi_pulse' | 'cinematic_drone';
  bgmVolume?: number;
  burnSubtitles?: boolean;
  audioId?: string;
  isSampleTest?: boolean;
  scenes: AiVideoSceneSpec[];
}): AiVideoEngineJob {
  const status = getAiVideoProvidersStatus();
  const providerInfo = status.providers.find((p) => p.id === params.provider);
  if (!providerInfo || !providerInfo.configured) {
    const err = new Error(
      providerInfo
        ? `${providerInfo.name} is not configured on the server. ${providerInfo.setupInstructions}`
        : 'Selected AI video generation provider is not configured on the server.'
    ) as Error & { code?: string; httpStatus?: number; missingEnvVars?: string[] };
    err.code = 'VIDEO_PROVIDER_NOT_CONFIGURED';
    err.httpStatus = 503;
    err.missingEnvVars = providerInfo?.missingEnvVars || [];
    throw err;
  }

  if (!Array.isArray(params.scenes) || params.scenes.length === 0 || params.scenes.length > 12) {
    throw new Error('Provide between 1 and 12 scenes for AI video generation.');
  }

  const spec = getModelSpec(params.provider, params.model);
  const resolution: AiVideoResolution = spec.supportedResolutions.includes(params.resolution)
    ? params.resolution
    : spec.supportedResolutions[0];

  const normalizedScenes: AiVideoSceneResult[] = params.scenes.map((sc, idx) => ({
    sceneNumber: idx + 1,
    heading: String(sc.heading || `Scene ${idx + 1}`).trim().slice(0, 100),
    narration: String(sc.narration || '').trim().slice(0, 500),
    visualPrompt: String(sc.visualPrompt || sc.heading || '').trim().slice(0, 800),
    durationSec: Math.max(
      spec.minDurationSec,
      Math.min(spec.maxDurationSec, Math.round(Number(sc.durationSec) || 5))
    ),
    status: 'pending',
    sourceType: 'ai_video',
    attempts: 0,
    maxAttempts: MAX_SCENE_RETRIES,
    provider: params.provider,
    model: spec.id,
    providerLabel: `AI Video · ${providerInfo.name}`,
  }));

  if (normalizedScenes.some((s) => s.visualPrompt.length < 6)) {
    throw new Error('Each scene must include a descriptive visual prompt for AI video generation.');
  }

  const estimate = estimateAiVideoCost({
    provider: params.provider,
    model: spec.id,
    resolution,
    aspectRatio: params.aspectRatio,
    scenes: normalizedScenes,
  });

  const now = new Date().toISOString();
  const job: AiVideoEngineJob = {
    id: `aivjob_${crypto.randomBytes(6).toString('hex')}`,
    uid: params.uid,
    title: String(params.title || 'AI Generated Video').trim().slice(0, 120),
    language: params.language || 'English',
    provider: params.provider,
    model: spec.id,
    aspectRatio: params.aspectRatio === '9:16' ? '9:16' : '16:9',
    resolution,
    styleBible: String(params.styleBible || '').trim().slice(0, 600),
    characterBible: String(params.characterBible || '').trim().slice(0, 600),
    transition: params.transition || 'fade',
    colorGrade: params.colorGrade || 'cinematic',
    bgmPreset: params.bgmPreset || 'none',
    bgmVolume: Math.max(0.05, Math.min(0.6, Number(params.bgmVolume ?? 0.16))),
    burnSubtitles: Boolean(params.burnSubtitles),
    audioId: params.audioId?.trim() || undefined,
    isSampleTest: Boolean(params.isSampleTest),
    status: 'queued',
    progressPercent: 0,
    statusMessage: `Queued ${normalizedScenes.length} AI video scene(s) on ${providerInfo.name}.`,
    estimatedCostUsd: estimate.estimatedCostUsd,
    actualCostUsd: 0,
    createdAt: now,
    updatedAt: now,
    scenes: normalizedScenes,
  };

  const state = loadAiVideoState();
  state.jobs.unshift(job);
  if (state.jobs.length > 80) state.jobs = state.jobs.slice(0, 80);
  saveAiVideoState();

  void executeAiVideoJob(job.id);
  return job;
}

export function retryFailedAiVideoScene(params: {
  uid: string;
  jobId: string;
  sceneNumber?: number;
  updatedPrompt?: string;
}): AiVideoEngineJob {
  const existing = getAiVideoJobById(params.jobId);
  if (!existing || existing.uid !== params.uid) {
    throw new Error('AI Video job not found.');
  }
  if (activeAiVideoJobs.has(params.jobId)) {
    throw new Error('This AI Video job is currently generating. Wait for the active step to finish.');
  }

  const status = getAiVideoProvidersStatus();
  const providerInfo = status.providers.find((p) => p.id === existing.provider);
  if (!providerInfo?.configured) {
    const err = new Error(
      `${providerInfo?.name || existing.provider} is not configured on the server. ${providerInfo?.setupInstructions || ''}`
    ) as Error & { code?: string; httpStatus?: number };
    err.code = 'VIDEO_PROVIDER_NOT_CONFIGURED';
    err.httpStatus = 503;
    throw err;
  }

  const targetSceneNumbers: number[] = [];
  const updated = mutateAiVideoJob(params.jobId, (j) => {
    for (const sc of j.scenes) {
      const matchesTarget =
        params.sceneNumber !== undefined ? sc.sceneNumber === params.sceneNumber : sc.status === 'failed';
      if (matchesTarget) {
        if (params.sceneNumber !== undefined && params.updatedPrompt?.trim()) {
          sc.visualPrompt = params.updatedPrompt.trim().slice(0, 800);
        }
        sc.status = 'pending';
        sc.error = undefined;
        targetSceneNumbers.push(sc.sceneNumber);
      }
    }
    j.status = 'queued';
    j.lastError = undefined;
    j.statusMessage = `Retrying ${targetSceneNumbers.length} failed AI video scene(s)...`;
  })!;

  if (targetSceneNumbers.length === 0) {
    throw new Error('No failed scenes found to retry.');
  }

  void executeAiVideoJob(params.jobId, targetSceneNumbers);
  return updated;
}

export function cancelAiVideoJob(uid: string, jobId: string): AiVideoEngineJob {
  const existing = getAiVideoJobById(jobId);
  if (!existing || existing.uid !== uid) {
    throw new Error('AI Video job not found.');
  }
  cancelledAiVideoJobs.add(jobId);
  return mutateAiVideoJob(jobId, (j) => {
    j.status = 'cancelled';
    j.statusMessage = 'Cancelled by creator.';
  })!;
}

/**
 * Hands off a completed Real AI Video job into the Approval Dashboard (`awaiting_approval`).
 * Enforces explicit creator approval before any YouTube PUBLIC upload can ever occur.
 */
export async function sendAiVideoJobToApprovalQueue(params: {
  uid: string;
  jobId: string;
  seoTitle?: string;
  seoDescription?: string;
  seoTags?: string[];
  seoHashtags?: string[];
}): Promise<{ aiJob: AiVideoEngineJob; approvalJobId: string }> {
  const aiJob = getAiVideoJobById(params.jobId);
  if (!aiJob || aiJob.uid !== params.uid) {
    throw new Error('AI Video job not found.');
  }
  if (aiJob.status !== 'completed' || !aiJob.finalVideo?.videoId) {
    throw new Error('Complete AI video generation and FFmpeg assembly before sending to the Approval Dashboard.');
  }
  if (aiJob.finalVideo.approvalJobId) {
    return { aiJob, approvalJobId: aiJob.finalVideo.approvalJobId };
  }

  const fullNarration = aiJob.scenes.map((s) => s.narration).filter(Boolean).join(' ');
  let title = params.seoTitle?.trim() || aiJob.title;
  let description = params.seoDescription?.trim() || '';
  let tags = Array.isArray(params.seoTags) ? params.seoTags : [];
  let hashtags = Array.isArray(params.seoHashtags) ? params.seoHashtags : [];

  if (!description || tags.length === 0) {
    try {
      const seo = await generateSeoMetadata({
        topic: aiJob.title,
        niche: aiJob.title,
        language: aiJob.language,
        scriptExcerpt: fullNarration.slice(0, 600),
      });
      title = params.seoTitle?.trim() || seo.optimizedTitle || aiJob.title;
      description = params.seoDescription?.trim() || seo.description || fullNarration;
      tags = tags.length > 0 ? tags : seo.tags || [];
      hashtags = hashtags.length > 0 ? hashtags : seo.hashtags || [];
    } catch {
      description = description || fullNarration || `${aiJob.title} — Generated with NEXORA Real AI Video Engine.`;
      hashtags = hashtags.length > 0 ? hashtags : ['#AIVideo', '#YouTube'];
    }
  }

  const now = new Date().toISOString();
  const approvalJobId = `job_${crypto.randomBytes(6).toString('hex')}`;
  const providerTag =
    aiJob.provider === 'google-veo'
      ? 'ai-video-veo'
      : aiJob.provider === 'replicate'
      ? 'ai-video-replicate'
      : 'ai-video-fal';

  const mediaSources = aiJob.scenes.map((sc) => ({
    sceneNumber: sc.sceneNumber,
    provider: providerTag as 'ai-video-veo' | 'ai-video-replicate' | 'ai-video-fal',
    mediaType: 'ai_video' as const,
    author: `${aiJob.model}`,
    license: 'Original AI-Generated Video',
  }));

  createJobRecord({
    id: approvalJobId,
    uid: params.uid,
    trigger: 'manual',
    status: 'awaiting_approval',
    currentStage: 'user_approval',
    createdAt: now,
    updatedAt: now,
    retryCount: 0,
    maxRetries: 2,
    niche: aiJob.title,
    language: aiJob.language,
    format: aiJob.aspectRatio,
    videoDuration: `${aiJob.finalVideo.durationSec}s (Real AI Video)`,
    targetVisibility: 'public',
    contentHash: computeContentHash(title, fullNarration || aiJob.id),
    approval: { decision: 'pending' },
    stages: PIPELINE_STAGES.map((stage) => ({
      stage,
      status:
        stage === 'user_approval' || stage === 'youtube_upload' || stage === 'analytics'
          ? 'pending'
          : 'completed',
      attempts: stage === 'user_approval' || stage === 'youtube_upload' || stage === 'analytics' ? 0 : 1,
      completedAt:
        stage === 'user_approval' || stage === 'youtube_upload' || stage === 'analytics' ? undefined : now,
      message:
        stage === 'visual_generation'
          ? `Generated ${aiJob.scenes.length} real moving AI video clips via ${aiJob.provider} (${aiJob.model})`
          : stage === 'user_approval'
          ? 'Ready in Approval Dashboard. Click APPROVE & UPLOAD (PUBLIC) or REJECT.'
          : 'Completed via Real AI Video Generation Engine',
    })),
    artifacts: {
      topic: aiJob.title,
      scriptTitle: aiJob.title,
      sceneCount: aiJob.scenes.length,
      audioId: aiJob.audioId,
      audioUrl: aiJob.audioId ? `/api/media/${aiJob.audioId}.wav` : undefined,
      visualProvider: `Real AI Video (${aiJob.provider} · ${aiJob.model})`,
      mediaSources,
      appliedEffects: [
        `Genuine Text-to-Video (${aiJob.model})`,
        `FFmpeg ${aiJob.transition} transitions`,
        `Color grade: ${aiJob.colorGrade}`,
      ],
      bgmPreset: aiJob.bgmPreset,
      videoId: aiJob.finalVideo.videoId,
      videoUrl: aiJob.finalVideo.videoUrl,
      srtUrl: aiJob.finalVideo.srtUrl,
      videoSizeBytes: aiJob.finalVideo.sizeBytes,
      videoDurationSec: aiJob.finalVideo.durationSec,
      thumbnailId: aiJob.finalVideo.thumbnailId,
      thumbnailUrl: aiJob.finalVideo.thumbnailUrl,
      seoTitle: title,
      seoDescription: description,
      seoTags: tags,
      seoHashtags: hashtags,
      qualityPassed: true,
      qualityNotes: [
        `All ${aiJob.scenes.length} scenes are genuine AI-generated moving video clips (${aiJob.model}).`,
        'Zero stock-photo or Ken Burns slideshow substitution.',
      ],
      qualityChecks: [
        {
          name: 'Real AI Video Streams (ffprobe)',
          passed: true,
          detail: `${aiJob.finalVideo.width}x${aiJob.finalVideo.height} · ${aiJob.finalVideo.durationSec}s · ${(aiJob.finalVideo.sizeBytes / (1024 * 1024)).toFixed(2)} MB`,
        },
        {
          name: 'Source Labeling & Originality',
          passed: true,
          detail: `${aiJob.scenes.length}/${aiJob.scenes.length} scenes tagged Original AI-Generated Video (${aiJob.model})`,
        },
      ],
    },
  });

  const updated = mutateAiVideoJob(params.jobId, (j) => {
    if (j.finalVideo) j.finalVideo.approvalJobId = approvalJobId;
  })!;

  updateUserState(params.uid, (u) => {
    u.recentTopics = [title, ...u.recentTopics.filter((t) => t !== title)].slice(0, 50);
  });

  addNotification(params.uid, {
    jobId: approvalJobId,
    severity: 'info',
    title: 'Real AI Video Sent to Approval Dashboard',
    message: `"${title}" is awaiting your explicit approval before YouTube upload.`,
  });

  return { aiJob: updated, approvalJobId };
}
