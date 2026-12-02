import {
  AnalyticsOptimizationInsight,
  AutonomousBootstrapResponse,
  AutonomousConfig,
  AutonomousJob,
  DailyUsageBucket,
  JobNotification,
  MediaProviderStatusInfo,
  MediaProviderTestResult,
  RenderedVideoResult,
  ResearchResult,
  ScriptResult,
  SeoResult,
  ServerConfigStatus,
  StockMediaItem,
  StockMediaProviderId,
  StudioLanguage,
  ThumbnailConcept,
  VerifiedYouTubeVideoStatus,
  VideoFormat,
  VoiceResult,
  YouTubeAnalyticsResponse,
  YouTubeChannelInfo,
  YouTubeVideoItem,
} from '../types/studio';
import { auth } from './firebase';

const RAW_API_BASE = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');

export function apiUrl(path: string): string {
  if (!RAW_API_BASE) return path;
  if (/^https?:\/\//i.test(path)) return path;
  return `${RAW_API_BASE}${path.startsWith('/') ? path : `/${path}`}`;
}

export function getApiOrigin(): string | null {
  if (!RAW_API_BASE) return null;
  try {
    return new URL(RAW_API_BASE).origin;
  } catch {
    return null;
  }
}

export function resolveMediaUrl(url?: string): string | undefined {
  if (!url) return url;
  if (!RAW_API_BASE || /^https?:\/\//i.test(url) || url.startsWith('data:')) return url;
  return apiUrl(url);
}

function normalizeJobMedia(job: AutonomousJob): AutonomousJob {
  if (!RAW_API_BASE || !job?.artifacts) return job;
  return {
    ...job,
    artifacts: {
      ...job.artifacts,
      audioUrl: resolveMediaUrl(job.artifacts.audioUrl),
      videoUrl: resolveMediaUrl(job.artifacts.videoUrl),
      srtUrl: resolveMediaUrl(job.artifacts.srtUrl),
      thumbnailUrl: resolveMediaUrl(job.artifacts.thumbnailUrl),
    },
  };
}

async function parseJsonOrThrow<T>(resp: Response): Promise<T> {
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const msg = (data as { error?: string }).error || `Request failed with status ${resp.status}`;
    throw new Error(msg);
  }
  return data as T;
}

async function getAuthHeaders(legacySessionToken?: string | null): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  const currentUser = auth.currentUser;
  if (currentUser) {
    try {
      const idToken = await currentUser.getIdToken();
      if (idToken) {
        headers.Authorization = `Bearer ${idToken}`;
      }
    } catch {
      // Fallback to unauthenticated or legacy session header if token fetch fails
    }
  }
  if (legacySessionToken) {
    headers['X-YouTube-Session'] = legacySessionToken;
  }
  return headers;
}

export async function fetchConfigStatus(): Promise<ServerConfigStatus> {
  const resp = await fetch(apiUrl('/api/config/status'));
  return parseJsonOrThrow<ServerConfigStatus>(resp);
}

// --- Configurable Multi-Provider Stock Media API ---
export async function apiFetchMediaProvidersStatus(): Promise<{
  providers: MediaProviderStatusInfo[];
  activeOrder: StockMediaProviderId[];
  anyStockProviderAvailable: boolean;
}> {
  const headers = await getAuthHeaders();
  const resp = await fetch(apiUrl('/api/media/providers/status'), { headers });
  return parseJsonOrThrow(resp);
}

export async function apiTestMediaProviders(): Promise<{
  results: MediaProviderTestResult[];
}> {
  const headers = await getAuthHeaders();
  const resp = await fetch(apiUrl('/api/media/providers/test'), {
    method: 'POST',
    headers,
  });
  return parseJsonOrThrow(resp);
}

export async function apiSearchStockMedia(params: {
  query: string;
  orientation: 'landscape' | 'portrait';
  mediaType?: 'image' | 'video' | 'all';
  provider?: StockMediaProviderId;
  limit?: number;
}): Promise<{
  items: StockMediaItem[];
  providerUsed: StockMediaProviderId | null;
  attemptedProviders: StockMediaProviderId[];
}> {
  const headers = await getAuthHeaders();
  const qs = new URLSearchParams({
    query: params.query,
    orientation: params.orientation,
    limit: String(params.limit ?? 6),
  });
  if (params.mediaType) qs.set('mediaType', params.mediaType);
  if (params.provider) qs.set('provider', params.provider);
  const resp = await fetch(apiUrl(`/api/media/stock/search?${qs.toString()}`), { headers });
  return parseJsonOrThrow(resp);
}

// --- Autonomous AI Operating System API ---
export async function apiAutonomousBootstrap(): Promise<AutonomousBootstrapResponse> {
  const headers = await getAuthHeaders();
  const resp = await fetch(apiUrl('/api/autonomous/bootstrap'), { headers });
  const data = await parseJsonOrThrow<AutonomousBootstrapResponse>(resp);
  return {
    ...data,
    jobs: Array.isArray(data.jobs) ? data.jobs.map(normalizeJobMedia) : [],
  };
}

export async function apiUpdateAutonomousConfig(
  patch: Partial<AutonomousConfig>
): Promise<{ config: AutonomousConfig }> {
  const headers = await getAuthHeaders();
  const resp = await fetch(apiUrl('/api/autonomous/config'), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(patch),
  });
  return parseJsonOrThrow<{ config: AutonomousConfig }>(resp);
}

export async function apiToggleAutomation(enabled: boolean): Promise<{ config: AutonomousConfig }> {
  const headers = await getAuthHeaders();
  const resp = await fetch(apiUrl('/api/autonomous/toggle'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ enabled }),
  });
  return parseJsonOrThrow<{ config: AutonomousConfig }>(resp);
}

export async function apiFetchAutonomousJobs(): Promise<{
  jobs: AutonomousJob[];
  pendingApprovalCount: number;
  rejectionHistory: import('../types/studio').RejectionHistoryEntry[];
  todayUsage: DailyUsageBucket;
  notifications: JobNotification[];
  analyticsInsight: AnalyticsOptimizationInsight | null;
}> {
  const headers = await getAuthHeaders();
  const resp = await fetch(apiUrl('/api/autonomous/jobs'), { headers });
  const data = await parseJsonOrThrow<{
    jobs: AutonomousJob[];
    pendingApprovalCount: number;
    rejectionHistory: import('../types/studio').RejectionHistoryEntry[];
    todayUsage: DailyUsageBucket;
    notifications: JobNotification[];
    analyticsInsight: AnalyticsOptimizationInsight | null;
  }>(resp);
  return {
    ...data,
    jobs: Array.isArray(data.jobs) ? data.jobs.map(normalizeJobMedia) : [],
  };
}

export async function apiRunAutonomousJob(overrides?: {
  niche?: string;
  language?: StudioLanguage;
  format?: VideoFormat;
  videoDuration?: string;
  scheduledPublishAt?: string;
}): Promise<{ job: AutonomousJob }> {
  const headers = await getAuthHeaders();
  const resp = await fetch(apiUrl('/api/autonomous/jobs/run'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(overrides || {}),
  });
  const data = await parseJsonOrThrow<{ job: AutonomousJob }>(resp);
  return { job: normalizeJobMedia(data.job) };
}

export async function apiApproveAutonomousJob(
  jobId: string,
  options?: {
    publishMode?: 'now' | 'scheduled';
    scheduledFor?: string;
    title?: string;
    description?: string;
    tags?: string[];
    hashtags?: string[];
  }
): Promise<{ job: AutonomousJob }> {
  const headers = await getAuthHeaders();
  const resp = await fetch(apiUrl(`/api/autonomous/jobs/${encodeURIComponent(jobId)}/approve`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(options || { publishMode: 'now' }),
  });
  const data = await parseJsonOrThrow<{ job: AutonomousJob }>(resp);
  return { job: normalizeJobMedia(data.job) };
}

export async function apiVerifyJobOnYouTube(jobId: string): Promise<{
  job: AutonomousJob;
  verification: VerifiedYouTubeVideoStatus;
}> {
  const headers = await getAuthHeaders();
  const resp = await fetch(apiUrl(`/api/autonomous/jobs/${encodeURIComponent(jobId)}/verify-youtube`), {
    method: 'POST',
    headers,
  });
  const data = await parseJsonOrThrow<{ job: AutonomousJob; verification: VerifiedYouTubeVideoStatus }>(resp);
  return { ...data, job: normalizeJobMedia(data.job) };
}

export async function apiRejectAutonomousJob(
  jobId: string,
  reason?: string
): Promise<{
  rejectedJob: AutonomousJob;
  replacementJob: AutonomousJob | null;
  replacementError?: string;
  rejectionHistory: import('../types/studio').RejectionHistoryEntry[];
}> {
  const headers = await getAuthHeaders();
  const resp = await fetch(apiUrl(`/api/autonomous/jobs/${encodeURIComponent(jobId)}/reject`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ reason }),
  });
  const data = await parseJsonOrThrow<{
    rejectedJob: AutonomousJob;
    replacementJob: AutonomousJob | null;
    replacementError?: string;
    rejectionHistory: import('../types/studio').RejectionHistoryEntry[];
  }>(resp);
  return {
    ...data,
    rejectedJob: normalizeJobMedia(data.rejectedJob),
    replacementJob: data.replacementJob ? normalizeJobMedia(data.replacementJob) : null,
  };
}

export async function apiRetryAutonomousJob(jobId: string): Promise<{ job: AutonomousJob }> {
  const headers = await getAuthHeaders();
  const resp = await fetch(apiUrl(`/api/autonomous/jobs/${encodeURIComponent(jobId)}/retry`), {
    method: 'POST',
    headers,
  });
  const data = await parseJsonOrThrow<{ job: AutonomousJob }>(resp);
  return { job: normalizeJobMedia(data.job) };
}

export async function apiCancelAutonomousJob(jobId: string): Promise<{ job: AutonomousJob }> {
  const headers = await getAuthHeaders();
  const resp = await fetch(apiUrl(`/api/autonomous/jobs/${encodeURIComponent(jobId)}/cancel`), {
    method: 'POST',
    headers,
  });
  const data = await parseJsonOrThrow<{ job: AutonomousJob }>(resp);
  return { job: normalizeJobMedia(data.job) };
}

export async function apiRunAnalyticsOptimizer(): Promise<{
  available: boolean;
  summary: string;
  insight: AnalyticsOptimizationInsight | null;
}> {
  const headers = await getAuthHeaders();
  const resp = await fetch(apiUrl('/api/autonomous/analytics/optimize'), {
    method: 'POST',
    headers,
  });
  return parseJsonOrThrow(resp);
}

export async function apiMarkNotificationsRead(notificationId?: string): Promise<void> {
  const headers = await getAuthHeaders();
  await fetch(apiUrl('/api/autonomous/notifications/read'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ notificationId }),
  });
}

// --- Studio AI Endpoints (Server-Side Free-Tier Gemini) ---
export async function apiResearchContent(params: {
  niche: string;
  language: StudioLanguage;
  focusQuery?: string;
}): Promise<ResearchResult> {
  const headers = await getAuthHeaders();
  const resp = await fetch(apiUrl('/api/ai/research'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow<ResearchResult>(resp);
}

export async function apiGenerateScript(params: {
  topic: string;
  niche: string;
  language: StudioLanguage;
  durationLabel: string;
  style: string;
  format: VideoFormat;
}): Promise<ScriptResult> {
  const headers = await getAuthHeaders();
  const resp = await fetch(apiUrl('/api/ai/script'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow<ScriptResult>(resp);
}

export async function apiGenerateVoice(params: {
  text: string;
  language: StudioLanguage;
  voiceName: string;
  stylePrompt: string;
}): Promise<VoiceResult> {
  const headers = await getAuthHeaders();
  const resp = await fetch(apiUrl('/api/ai/voice'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(params),
  });
  const data = await parseJsonOrThrow<VoiceResult>(resp);
  return {
    ...data,
    audioUrl: resolveMediaUrl(data.audioUrl) || data.audioUrl,
  };
}

export async function apiGenerateThumbnailConcepts(params: {
  topic: string;
  niche: string;
  language: StudioLanguage;
}): Promise<ThumbnailConcept[]> {
  const headers = await getAuthHeaders();
  const resp = await fetch(apiUrl('/api/ai/thumbnail-concepts'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(params),
  });
  const data = await parseJsonOrThrow<{ concepts: ThumbnailConcept[] }>(resp);
  return data.concepts || [];
}

export async function apiGenerateSeo(params: {
  topic: string;
  niche: string;
  language: StudioLanguage;
  scriptExcerpt?: string;
}): Promise<SeoResult> {
  const headers = await getAuthHeaders();
  const resp = await fetch(apiUrl('/api/ai/seo'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow<SeoResult>(resp);
}

export async function apiRenderVideo(params: {
  scenes: { frameBase64: string; durationSec: number; subtitle: string }[];
  format: VideoFormat;
  transition: 'fade' | 'wipeleft' | 'slideleft' | 'dissolve' | 'none';
  burnSubtitles: boolean;
  audioId?: string;
  voiceFile?: File | null;
  bgmPreset: 'none' | 'ambient_pad' | 'lo_fi_pulse' | 'cinematic_drone';
  bgmFile?: File | null;
  bgmVolume: number;
}): Promise<RenderedVideoResult> {
  const headers = await getAuthHeaders();
  const form = new FormData();
  form.append(
    'payload',
    JSON.stringify({
      scenes: params.scenes,
      format: params.format,
      transition: params.transition,
      burnSubtitles: params.burnSubtitles,
      audioId: params.audioId,
      bgmPreset: params.bgmPreset,
      bgmVolume: params.bgmVolume,
    })
  );
  if (params.voiceFile) form.append('voiceFile', params.voiceFile);
  if (params.bgmFile) form.append('bgmFile', params.bgmFile);

  const resp = await fetch(apiUrl('/api/video/render'), {
    method: 'POST',
    headers,
    body: form,
  });
  const data = await parseJsonOrThrow<RenderedVideoResult>(resp);
  return {
    ...data,
    videoUrl: resolveMediaUrl(data.videoUrl) || data.videoUrl,
    srtUrl: resolveMediaUrl(data.srtUrl) || data.srtUrl,
  };
}

// --- YouTube OAuth & Data/Analytics API ---
export async function apiGetYouTubeAuthUrl(): Promise<{ url: string; redirectUri: string }> {
  const headers = await getAuthHeaders();
  const resp = await fetch(apiUrl('/api/youtube/auth/url'), { headers });
  return parseJsonOrThrow<{ url: string; redirectUri: string }>(resp);
}

export async function apiSelectYouTubeChannel(channelId: string): Promise<{
  selectedChannelId: string;
  channel: YouTubeChannelInfo | null;
  channels: YouTubeChannelInfo[];
}> {
  const headers = await getAuthHeaders();
  const resp = await fetch(apiUrl('/api/youtube/select-channel'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ channelId }),
  });
  return parseJsonOrThrow(resp);
}

export async function apiFetchYouTubeChannel(
  sessionToken: string | null
): Promise<{
  connected: boolean;
  needsReconnect?: boolean;
  channel: YouTubeChannelInfo | null;
  channels?: YouTubeChannelInfo[];
}> {
  const headers = await getAuthHeaders(sessionToken);
  const resp = await fetch(apiUrl('/api/youtube/channel'), { headers });
  return parseJsonOrThrow(resp);
}

export async function apiFetchYouTubeVideos(
  sessionToken: string | null,
  maxResults = 25
): Promise<{ channel: YouTubeChannelInfo; videos: YouTubeVideoItem[] }> {
  const headers = await getAuthHeaders(sessionToken);
  const resp = await fetch(apiUrl(`/api/youtube/videos?maxResults=${maxResults}`), { headers });
  return parseJsonOrThrow<{ channel: YouTubeChannelInfo; videos: YouTubeVideoItem[] }>(resp);
}

export async function apiUpdateYouTubeVideo(
  sessionToken: string | null,
  videoId: string,
  payload: {
    title: string;
    description: string;
    tags: string[];
    categoryId: string;
    privacyStatus: string;
    userConfirmed: boolean;
  }
) {
  const headers = await getAuthHeaders(sessionToken);
  const resp = await fetch(apiUrl(`/api/youtube/videos/${encodeURIComponent(videoId)}`), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<{ updated: unknown }>(resp);
}

export async function apiFetchYouTubeAnalytics(
  sessionToken: string | null,
  days: number
): Promise<YouTubeAnalyticsResponse> {
  const headers = await getAuthHeaders(sessionToken);
  const resp = await fetch(apiUrl(`/api/youtube/analytics?days=${days}`), { headers });
  return parseJsonOrThrow<YouTubeAnalyticsResponse>(resp);
}

export async function apiDisconnectYouTube(sessionToken: string | null): Promise<void> {
  const headers = await getAuthHeaders(sessionToken);
  await fetch(apiUrl('/api/youtube/disconnect'), {
    method: 'POST',
    headers,
  });
}

export async function apiUploadYouTubeVideoWithProgress(
  sessionToken: string | null,
  formData: FormData,
  onProgress: (percent: number) => void
): Promise<{ videoId: string; youtubeUrl: string; scheduled: boolean; thumbnailAttached: boolean }> {
  const headers = await getAuthHeaders(sessionToken);
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', apiUrl('/api/youtube/upload'));
    for (const [k, v] of Object.entries(headers)) {
      xhr.setRequestHeader(k, v);
    }
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        onProgress(Math.min(95, Math.round((ev.loaded / ev.total) * 95)));
      }
    };
    xhr.onload = () => {
      try {
        const parsed = JSON.parse(xhr.responseText || '{}');
        if (xhr.status >= 200 && xhr.status < 300) {
          onProgress(100);
          resolve(parsed);
        } else {
          reject(new Error(parsed.error || `Upload failed (${xhr.status})`));
        }
      } catch {
        reject(new Error(`Upload failed (${xhr.status})`));
      }
    };
    xhr.onerror = () => reject(new Error('Network error during video upload.'));
    xhr.send(formData);
  });
}
