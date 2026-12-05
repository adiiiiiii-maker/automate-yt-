import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { ALL_STOCK_PROVIDERS, sanitizeProviderOrder, type StockMediaProviderId } from './mediaProviders.ts';
import { recordServerError } from './monitor.ts';

export const DATA_DIR = path.resolve(
  process.env.NEXORA_DATA_DIR?.trim() || path.join(process.cwd(), '.nexora-data')
);
const STATE_FILE = path.resolve(DATA_DIR, 'state.json');
const STATE_BACKUP_FILE = path.resolve(DATA_DIR, 'state.json.bak');
const MASTER_KEY_FILE = path.resolve(DATA_DIR, '.master.key');

export type PipelineStageKey =
  | 'topic_research'
  | 'content_planning'
  | 'script_generation'
  | 'voice_generation'
  | 'visual_generation'
  | 'video_editing'
  | 'subtitle_generation'
  | 'background_music'
  | 'thumbnail_creation'
  | 'seo_generation'
  | 'render_mp4'
  | 'quality_check'
  | 'user_approval'
  | 'youtube_upload'
  | 'analytics';

export const PIPELINE_STAGES: PipelineStageKey[] = [
  'topic_research',
  'content_planning',
  'script_generation',
  'voice_generation',
  'visual_generation',
  'video_editing',
  'subtitle_generation',
  'background_music',
  'thumbnail_creation',
  'seo_generation',
  'render_mp4',
  'quality_check',
  'user_approval',
  'youtube_upload',
  'analytics',
];

export interface StoredChannelSummary {
  id: string;
  title: string;
  customUrl: string;
  description: string;
  thumbnailUrl: string;
  publishedAt: string;
  subscriberCount: number;
  hiddenSubscriberCount: boolean;
  viewCount: number;
  videoCount: number;
  uploadsPlaylistId: string;
}

export interface EncryptedBlob {
  iv: string;
  tag: string;
  ciphertext: string;
}

export interface StoredYouTubeAuth {
  encryptedAccessToken: EncryptedBlob;
  encryptedRefreshToken?: EncryptedBlob;
  expiresAt: number;
  scope: string;
  googleEmail: string;
  connectedAt: string;
  channels: StoredChannelSummary[];
  selectedChannelId: string;
  needsReconnect: boolean;
  lastError?: string;
}

export interface AutonomousConfig {
  enabled: boolean;
  dailyUploadFrequency: number;
  contentType: 'shorts' | 'long' | 'both';
  preferredLanguage: 'English' | 'Hindi' | 'Marathi';
  preferredNiche: string;
  videoDuration: string;
  publishScheduleTimes: string[]; // HH:MM (24h UTC)
  autoPublicPublish: boolean; // Default true: approved videos publish as PUBLIC via videos.insert
  dailyMaxGeminiCalls: number;
  dailyMaxUploads: number;
  dailyBudgetUsdCap: number;
  categoryId: string;
  preferredMediaProviders: StockMediaProviderId[];
  lastScheduledRunAt: string | null;
  nextScheduledRunAt: string | null;
  updatedAt: string;
}

export interface QualityCheckItem {
  name: string;
  passed: boolean;
  detail: string;
}

export interface RejectionHistoryEntry {
  id: string;
  jobId: string;
  topic: string;
  title: string;
  niche: string;
  reason: string;
  rejectedAt: string;
  replacementJobId?: string;
}

export interface JobStageState {
  stage: PipelineStageKey;
  status: 'pending' | 'running' | 'completed' | 'skipped' | 'blocked' | 'failed';
  startedAt?: string;
  completedAt?: string;
  attempts: number;
  message?: string;
  error?: string;
}

export interface JobApprovalState {
  decision: 'pending' | 'approved' | 'rejected';
  decidedAt?: string;
  publishMode?: 'now' | 'scheduled';
  scheduledFor?: string;
  rejectionReason?: string;
  replacementJobId?: string;
}

export interface AutonomousJob {
  id: string;
  uid: string;
  trigger: 'scheduled' | 'manual' | 'resumed' | 'replacement';
  status:
    | 'queued'
    | 'running'
    | 'retrying'
    | 'awaiting_approval'
    | 'approved_scheduled'
    | 'uploading'
    | 'completed'
    | 'rejected'
    | 'completed_with_warnings'
    | 'failed'
    | 'cancelled';
  currentStage: PipelineStageKey;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  retryCount: number;
  maxRetries: number;
  nextRetryAt?: string;
  niche: string;
  language: 'English' | 'Hindi' | 'Marathi';
  format: '16:9' | '9:16';
  videoDuration: string;
  targetVisibility: 'public';
  scheduledPublishAt?: string;
  contentHash?: string;
  replacesJobId?: string;
  approval: JobApprovalState;
  stages: JobStageState[];
  artifacts: {
    topic?: string;
    researchSummary?: string;
    keywords?: string[];
    researchCandidates?: Array<{ title: string; angle: string; momentum: string }>;
    selectionRationale?: string;
    plannedTransition?: 'fade' | 'dissolve' | 'wipeleft' | 'slideleft';
    plannedColorGrade?: 'studio' | 'cinematic' | 'vibrant';
    scriptTitle?: string;
    hook?: string;
    sceneCount?: number;
    persistedScript?: {
      title: string;
      language: string;
      durationLabel: string;
      style: string;
      hook: string;
      introduction: string;
      scenes: Array<{
        sceneNumber: number;
        timestamp: string;
        durationSec: number;
        heading: string;
        narration: string;
        visualCue: string;
        onScreenText: string;
      }>;
      outroCta: string;
      fullNarration: string;
    };
    audioId?: string;
    audioUrl?: string;
    audioDurationSec?: number;
    visualProvider?: string;
    mediaSources?: Array<{
      sceneNumber: number;
      provider: string;
      mediaType: 'video' | 'image' | 'generated' | 'ai_video';
      author: string;
      license: string;
      sourceUrl?: string;
    }>;
    bgmPreset?: string;
    appliedEffects?: string[];
    videoId?: string;
    videoUrl?: string;
    srtUrl?: string;
    videoSizeBytes?: number;
    videoDurationSec?: number;
    thumbnailId?: string;
    thumbnailUrl?: string;
    seoTitle?: string;
    seoDescription?: string;
    seoTags?: string[];
    seoHashtags?: string[];
    qualityPassed?: boolean;
    qualityNotes?: string[];
    qualityChecks?: QualityCheckItem[];
    uploadProgress?: number;
    uploadStatusMessage?: string;
    youtubeUploadStatus?: string;
    processingStatus?: string;
    confirmedPrivacyStatus?: string;
    youtubeVerifiedAt?: string;
    thumbnailAttached?: boolean;
    thumbnailError?: string;
    youtubeVideoId?: string;
    youtubeUrl?: string;
    uploadSkippedReason?: string;
    uploadError?: string;
    analyticsSummary?: string;
    nextOptimizationDirective?: string;
  };
  lastError?: string;
}

export interface JobNotification {
  id: string;
  uid: string;
  jobId?: string;
  severity: 'success' | 'warning' | 'error' | 'info';
  title: string;
  message: string;
  read: boolean;
  createdAt: string;
}

export interface DailyUsageBucket {
  date: string; // YYYY-MM-DD
  geminiCalls: number;
  ttsCalls: number;
  videosRendered: number;
  uploads: number;
  estimatedCostUsd: number;
}

export interface AnalyticsOptimizationInsight {
  updatedAt: string;
  summary: string;
  winningPatterns: string[];
  recommendedTopics: string[];
  recommendedFormat: '16:9' | '9:16';
  avoidTopics: string[];
}

export interface UserAutonomousState {
  uid: string;
  email: string;
  youtubeAuth: StoredYouTubeAuth | null;
  config: AutonomousConfig;
  uploadedHashes: Record<string, { videoId: string; title: string; uploadedAt: string }>;
  recentTopics: string[];
  rejectionHistory: RejectionHistoryEntry[];
  dailyUsage: Record<string, DailyUsageBucket>;
  analyticsInsight: AnalyticsOptimizationInsight | null;
}

interface PersistedRootState {
  version: number;
  users: Record<string, UserAutonomousState>;
  jobs: AutonomousJob[];
  notifications: JobNotification[];
}

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
}

let cachedMasterKey: Buffer | null = null;

function getMasterKey(): Buffer {
  if (cachedMasterKey) return cachedMasterKey;
  const envKey = process.env.TOKEN_ENCRYPTION_KEY?.trim();
  if (envKey && envKey.length >= 16) {
    cachedMasterKey = crypto.createHash('sha256').update(envKey).digest();
    return cachedMasterKey;
  }
  ensureDataDir();
  if (fs.existsSync(MASTER_KEY_FILE)) {
    const hex = fs.readFileSync(MASTER_KEY_FILE, 'utf-8').trim();
    if (/^[a-f0-9]{64}$/i.test(hex)) {
      cachedMasterKey = Buffer.from(hex, 'hex');
      return cachedMasterKey;
    }
  }
  const generated = crypto.randomBytes(32);
  fs.writeFileSync(MASTER_KEY_FILE, generated.toString('hex'), { mode: 0o600 });
  cachedMasterKey = generated;
  return cachedMasterKey;
}

export function encryptSecret(plaintext: string): EncryptedBlob {
  const key = getMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
  };
}

export function decryptSecret(blob: EncryptedBlob): string {
  const key = getMasterKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(blob.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(blob.tag, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(blob.ciphertext, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

let memoryState: PersistedRootState | null = null;

function parsePersistedStateFile(filePath: string): PersistedRootState | null {
  if (!fs.existsSync(filePath)) return null;
  const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as PersistedRootState;
  const users = parsed.users || {};
  for (const user of Object.values(users)) {
    if (user?.config) {
      user.config.preferredMediaProviders = sanitizeProviderOrder(
        user.config.preferredMediaProviders
      );
      if (typeof user.config.autoPublicPublish !== 'boolean') {
        user.config.autoPublicPublish = true;
      }
    }
    if (!Array.isArray(user.rejectionHistory)) {
      user.rejectionHistory = [];
    }
  }
  const jobs = Array.isArray(parsed.jobs)
    ? parsed.jobs.map((j) => ({
        ...j,
        targetVisibility: 'public' as const,
        approval: j.approval || {
          decision: j.artifacts?.youtubeVideoId ? ('approved' as const) : ('pending' as const),
        },
      }))
    : [];
  return {
    version: parsed.version || 2,
    users,
    jobs,
    notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
  };
}

function loadState(): PersistedRootState {
  if (memoryState) return memoryState;
  ensureDataDir();
  if (fs.existsSync(STATE_FILE)) {
    try {
      const primary = parsePersistedStateFile(STATE_FILE);
      if (primary) {
        memoryState = primary;
        return memoryState;
      }
    } catch (err) {
      recordServerError('store:loadState', err, { context: { file: 'state.json' } });
      // Attempt automatic crash recovery from rolling backup before falling back to empty state
      if (fs.existsSync(STATE_BACKUP_FILE)) {
        try {
          const recovered = parsePersistedStateFile(STATE_BACKUP_FILE);
          if (recovered) {
            memoryState = recovered;
            return memoryState;
          }
        } catch (bakErr) {
          recordServerError('store:loadBackup', bakErr, { context: { file: 'state.json.bak' } });
        }
      }
    }
  } else if (fs.existsSync(STATE_BACKUP_FILE)) {
    try {
      const recovered = parsePersistedStateFile(STATE_BACKUP_FILE);
      if (recovered) {
        memoryState = recovered;
        return memoryState;
      }
    } catch (bakErr) {
      recordServerError('store:loadBackup', bakErr, { context: { file: 'state.json.bak' } });
    }
  }
  memoryState = { version: 2, users: {}, jobs: [], notifications: [] };
  return memoryState;
}

function saveState(): void {
  ensureDataDir();
  const state = loadState();
  const serialized = JSON.stringify(state, null, 2);
  const tmpFile = `${STATE_FILE}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpFile, serialized, { mode: 0o600 });
  if (fs.existsSync(STATE_FILE)) {
    try {
      fs.copyFileSync(STATE_FILE, STATE_BACKUP_FILE);
    } catch {
      // Non-fatal backup copy failure; proceed with atomic primary write
    }
  }
  fs.renameSync(tmpFile, STATE_FILE);
}

export interface StorageDiagnostics {
  dataDir: string;
  customVolumeConfigured: boolean;
  writable: boolean;
  stateFileExists: boolean;
  stateFileBytes: number;
  backupExists: boolean;
  userCount: number;
  jobCount: number;
  tokenEncryptionMode: 'env-key-aes256gcm' | 'local-key-aes256gcm';
}

export function getStorageDiagnostics(): StorageDiagnostics {
  let writable = false;
  try {
    ensureDataDir();
    const probe = path.join(DATA_DIR, `.write-probe-${process.pid}`);
    fs.writeFileSync(probe, 'ok', { mode: 0o600 });
    fs.unlinkSync(probe);
    writable = true;
  } catch {
    writable = false;
  }

  const stateFileExists = fs.existsSync(STATE_FILE);
  const stateFileBytes = stateFileExists ? fs.statSync(STATE_FILE).size : 0;
  const backupExists = fs.existsSync(STATE_BACKUP_FILE);
  const state = loadState();
  const envKey = process.env.TOKEN_ENCRYPTION_KEY?.trim() || '';

  return {
    dataDir: DATA_DIR,
    customVolumeConfigured: Boolean(process.env.NEXORA_DATA_DIR?.trim()),
    writable,
    stateFileExists,
    stateFileBytes,
    backupExists,
    userCount: Object.keys(state.users).length,
    jobCount: state.jobs.length,
    tokenEncryptionMode: envKey.length >= 16 ? 'env-key-aes256gcm' : 'local-key-aes256gcm',
  };
}

export function defaultAutonomousConfig(): AutonomousConfig {
  return {
    enabled: false,
    dailyUploadFrequency: 1,
    contentType: 'shorts',
    preferredLanguage: 'English',
    preferredNiche: 'Technology & AI Productivity',
    videoDuration: '45 seconds (YouTube Short)',
    publishScheduleTimes: ['14:00'],
    autoPublicPublish: true, // Default PUBLIC publishing once user approves video
    dailyMaxGeminiCalls: 40,
    dailyMaxUploads: 3,
    dailyBudgetUsdCap: 2.0,
    categoryId: '28',
    preferredMediaProviders: [...ALL_STOCK_PROVIDERS],
    lastScheduledRunAt: null,
    nextScheduledRunAt: null,
    updatedAt: new Date().toISOString(),
  };
}

export function getOrCreateUserState(uid: string, email = ''): UserAutonomousState {
  const state = loadState();
  if (!state.users[uid]) {
    state.users[uid] = {
      uid,
      email,
      youtubeAuth: null,
      config: defaultAutonomousConfig(),
      uploadedHashes: {},
      recentTopics: [],
      rejectionHistory: [],
      dailyUsage: {},
      analyticsInsight: null,
    };
    saveState();
  } else {
    let dirty = false;
    if (email && !state.users[uid].email) {
      state.users[uid].email = email;
      dirty = true;
    }
    if (!Array.isArray(state.users[uid].rejectionHistory)) {
      state.users[uid].rejectionHistory = [];
      dirty = true;
    }
    if (dirty) saveState();
  }
  return state.users[uid];
}

export function getAllUserStates(): UserAutonomousState[] {
  return Object.values(loadState().users);
}

export function updateUserState(
  uid: string,
  updater: (user: UserAutonomousState) => void,
  email = ''
): UserAutonomousState {
  const user = getOrCreateUserState(uid, email);
  updater(user);
  saveState();
  return user;
}

export function getTodayDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export function getTodayUsage(user: UserAutonomousState): DailyUsageBucket {
  const today = getTodayDateKey();
  if (!user.dailyUsage[today]) {
    user.dailyUsage[today] = {
      date: today,
      geminiCalls: 0,
      ttsCalls: 0,
      videosRendered: 0,
      uploads: 0,
      estimatedCostUsd: 0,
    };
  }
  return user.dailyUsage[today];
}

export function recordDailyUsage(
  uid: string,
  delta: Partial<Omit<DailyUsageBucket, 'date'>>
): DailyUsageBucket {
  let result!: DailyUsageBucket;
  updateUserState(uid, (user) => {
    const bucket = getTodayUsage(user);
    bucket.geminiCalls += delta.geminiCalls || 0;
    bucket.ttsCalls += delta.ttsCalls || 0;
    bucket.videosRendered += delta.videosRendered || 0;
    bucket.uploads += delta.uploads || 0;
    bucket.estimatedCostUsd = Number(
      (bucket.estimatedCostUsd + (delta.estimatedCostUsd || 0)).toFixed(4)
    );
    result = { ...bucket };
  });
  return result;
}

// --- Jobs CRUD ---
export function listJobsForUser(uid: string, limit = 40): AutonomousJob[] {
  return loadState()
    .jobs.filter((j) => j.uid === uid)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, limit);
}

export function listAllActiveJobs(): AutonomousJob[] {
  return loadState().jobs.filter((j) =>
    ['queued', 'running', 'retrying', 'uploading'].includes(j.status)
  );
}

export function listProtectedMediaFilenames(): Set<string> {
  const protectedSet = new Set<string>();
  // Protect permanent media for active, queued, awaiting approval, scheduled, uploading, failed (retryable), and completed jobs
  const protectedStatuses = new Set<AutonomousJob['status']>([
    'queued',
    'running',
    'retrying',
    'awaiting_approval',
    'approved_scheduled',
    'uploading',
    'failed',
    'completed',
    'completed_with_warnings',
  ]);
  for (const job of loadState().jobs) {
    if (!protectedStatuses.has(job.status)) continue;
    if (job.artifacts.videoId) {
      protectedSet.add(`${job.artifacts.videoId}.mp4`);
      protectedSet.add(`${job.artifacts.videoId}.srt`);
    }
    if (job.artifacts.audioId) {
      protectedSet.add(`${job.artifacts.audioId}.wav`);
    }
    if (job.artifacts.thumbnailId) {
      protectedSet.add(`${job.artifacts.thumbnailId}.png`);
    }
  }
  return protectedSet;
}

export function listScheduledApprovedJobs(): AutonomousJob[] {
  return loadState().jobs.filter(
    (j) => j.status === 'approved_scheduled' && j.approval?.decision === 'approved'
  );
}

export function listPendingApprovalJobsForUser(uid: string): AutonomousJob[] {
  return loadState()
    .jobs.filter((j) => j.uid === uid && j.status === 'awaiting_approval')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function getJobById(jobId: string): AutonomousJob | undefined {
  return loadState().jobs.find((j) => j.id === jobId);
}

export function createJobRecord(job: AutonomousJob): AutonomousJob {
  const state = loadState();
  state.jobs.unshift(job);
  if (state.jobs.length > 200) {
    state.jobs = state.jobs.slice(0, 200);
  }
  saveState();
  return job;
}

export function mutateJobRecord(
  jobId: string,
  mutator: (job: AutonomousJob) => void
): AutonomousJob | undefined {
  const state = loadState();
  const job = state.jobs.find((j) => j.id === jobId);
  if (!job) return undefined;
  mutator(job);
  job.updatedAt = new Date().toISOString();
  saveState();
  return job;
}

export function recordRejectionHistory(
  uid: string,
  entry: Omit<RejectionHistoryEntry, 'id' | 'rejectedAt'>
): RejectionHistoryEntry {
  const item: RejectionHistoryEntry = {
    id: `rej_${crypto.randomBytes(6).toString('hex')}`,
    ...entry,
    rejectedAt: new Date().toISOString(),
  };
  updateUserState(uid, (user) => {
    user.rejectionHistory = [item, ...(user.rejectionHistory || [])].slice(0, 60);
    if (entry.topic && !user.recentTopics.includes(entry.topic)) {
      user.recentTopics = [entry.topic, ...user.recentTopics].slice(0, 50);
    }
  });
  return item;
}

// --- Notifications CRUD ---
export function addNotification(
  uid: string,
  input: Omit<JobNotification, 'id' | 'uid' | 'read' | 'createdAt'>
): JobNotification {
  const state = loadState();
  const notif: JobNotification = {
    id: `ntf_${crypto.randomBytes(6).toString('hex')}`,
    uid,
    jobId: input.jobId,
    severity: input.severity,
    title: input.title,
    message: input.message,
    read: false,
    createdAt: new Date().toISOString(),
  };
  state.notifications.unshift(notif);
  if (state.notifications.length > 300) {
    state.notifications = state.notifications.slice(0, 300);
  }
  saveState();
  return notif;
}

export function listNotificationsForUser(uid: string, limit = 30): JobNotification[] {
  return loadState()
    .notifications.filter((n) => n.uid === uid)
    .slice(0, limit);
}

export function markNotificationsRead(uid: string, notificationId?: string): void {
  const state = loadState();
  for (const n of state.notifications) {
    if (n.uid !== uid) continue;
    if (!notificationId || n.id === notificationId) {
      n.read = true;
    }
  }
  saveState();
}

export function computeContentHash(title: string, scriptExcerpt: string): string {
  const safeTitle = String(title || '');
  const safeExcerpt = String(scriptExcerpt || '');
  const norm = `${safeTitle.toLowerCase().replace(/[^a-z0-9\u0900-\u097f]+/g, '')}::${safeExcerpt
    .slice(0, 240)
    .toLowerCase()
    .replace(/\s+/g, '')}`;
  return crypto.createHash('sha256').update(norm).digest('hex').slice(0, 24);
}
