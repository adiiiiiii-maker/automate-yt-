export type NavModule =
  | 'dashboard'
  | 'approval'
  | 'research'
  | 'script'
  | 'voice'
  | 'video'
  | 'thumbnail'
  | 'seo'
  | 'channel'
  | 'workflow'
  | 'publishing'
  | 'analytics'
  | 'settings';

export type StudioLanguage = 'English' | 'Hindi' | 'Marathi';
export type VideoFormat = '16:9' | '9:16';
export type PrivacyStatus = 'private' | 'unlisted' | 'public';

export interface UserSettings {
  uid: string;
  displayName: string;
  defaultLanguage: StudioLanguage;
  defaultFormat: VideoFormat;
  requirePublishApproval: boolean;
  autoSaveOutputs: boolean;
  defaultPrivacy: PrivacyStatus;
  defaultCategory: string;
  geminiCallsCount: number;
  videosRenderedCount: number;
  audioGeneratedCount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StudioProject {
  id: string;
  ownerId: string;
  title: string;
  niche: string;
  language: StudioLanguage;
  format: VideoFormat;
  status: 'draft' | 'scripted' | 'voiced' | 'rendered' | 'ready_for_review' | 'published';
  scriptText: string;
  hook: string;
  seoTitle: string;
  seoDescription: string;
  tags: string[];
  hashtags: string[];
  youtubeVideoId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ResearchTopic {
  topic: string;
  trendMomentum: string;
  searchIntent: string;
  angle: string;
}

export interface ResearchVideoIdea {
  title: string;
  format: VideoFormat;
  hookAngle: string;
  estimatedRetentionDriver: string;
}

export interface ResearchKeyword {
  keyword: string;
  intent: string;
  competition: 'Low' | 'Medium' | 'High';
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface ResearchResult {
  niche: string;
  language: StudioLanguage;
  summary: string;
  competitionLevel: 'Low' | 'Medium' | 'High';
  competitionAnalysis: string;
  trendingTopics: ResearchTopic[];
  videoIdeas: ResearchVideoIdea[];
  keywords: ResearchKeyword[];
  suggestedTitles: string[];
  sources: GroundingSource[];
}

export interface ResearchReportDoc {
  id: string;
  ownerId: string;
  niche: string;
  summary: string;
  competitionLevel: 'Low' | 'Medium' | 'High';
  keywords: string[];
  suggestedTitles: string[];
  createdAt?: unknown;
}

export interface ScriptScene {
  sceneNumber: number;
  timestamp: string;
  durationSec: number;
  heading: string;
  narration: string;
  visualCue: string;
  onScreenText: string;
}

export interface ScriptResult {
  title: string;
  language: StudioLanguage;
  durationLabel: string;
  style: string;
  hook: string;
  introduction: string;
  scenes: ScriptScene[];
  outroCta: string;
  fullNarration: string;
}

export interface VoiceResult {
  audioId: string;
  audioUrl: string;
  mimeType: string;
  sizeBytes: number;
  durationEstimateSec: number;
  language: StudioLanguage;
  voiceName: string;
}

export interface ThumbnailConcept {
  name: string;
  headline: string;
  subheadline: string;
  kicker: string;
  bgStart: string;
  bgEnd: string;
  accentColor: string;
  textColor: string;
  layout: 'split-bold' | 'cinematic-center' | 'editorial-bar' | 'comparison-frame';
  ctrRationale: string;
}

export interface SeoKeywordSuggestion {
  keyword: string;
  searchIntent: string;
  competition: 'Low' | 'Medium' | 'High';
}

export interface SeoResult {
  titles: string[];
  description: string;
  tags: string[];
  hashtags: string[];
  keywords: SeoKeywordSuggestion[];
  thumbnailRecommendations: string[];
}

export interface RenderedVideoResult {
  videoId: string;
  videoUrl: string;
  srtUrl: string;
  sizeBytes: number;
  durationSec: number;
  width: number;
  height: number;
  format: VideoFormat;
}

export type WorkflowStepKey =
  | 'research'
  | 'script'
  | 'voice'
  | 'video'
  | 'thumbnail'
  | 'seo'
  | 'review'
  | 'upload'
  | 'schedule';

export interface AutomationWorkflowDoc {
  id: string;
  ownerId: string;
  name: string;
  niche: string;
  language: StudioLanguage;
  format: VideoFormat;
  requireApproval: boolean;
  enabledSteps: WorkflowStepKey[];
  lastRunStatus: 'idle' | 'running' | 'awaiting_approval' | 'completed' | 'failed';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PublishingEntryDoc {
  id: string;
  ownerId: string;
  title: string;
  description: string;
  categoryId: string;
  privacyStatus: PrivacyStatus;
  scheduledAt: string;
  status: 'pending_approval' | 'uploading' | 'published' | 'scheduled' | 'failed';
  youtubeVideoId: string;
  youtubeUrl: string;
  errorMessage: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ActivityLogDoc {
  id: string;
  ownerId: string;
  module: string;
  action: string;
  status: 'success' | 'warning' | 'error' | 'info';
  details: string;
  createdAt?: unknown;
}

export interface YouTubeChannelInfo {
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

export interface YouTubeVideoItem {
  id: string;
  title: string;
  description: string;
  thumbnailUrl: string;
  publishedAt: string;
  privacyStatus: string;
  publishAt: string | null;
  viewCount: number;
  likeCount: number;
  commentCount: number;
  duration: string;
  tags: string[];
  categoryId: string;
}

export interface YouTubeAnalyticsRow {
  day: string;
  views: number;
  estimatedMinutesWatched: number;
  averageViewDuration: number;
  subscribersGained: number;
  subscribersLost: number;
  likes: number;
  comments: number;
  shares: number;
}

export interface YouTubeAnalyticsResponse {
  available: boolean;
  reason?: string;
  rangeDays: number;
  totals: {
    views: number;
    watchTimeMinutes: number;
    averageViewDurationSec: number;
    netSubscribers: number;
    likes: number;
    comments: number;
    shares: number;
  };
  rows: YouTubeAnalyticsRow[];
}

export type StockMediaProviderId = 'pixabay' | 'unsplash';
export type VisualEngineProviderId = StockMediaProviderId | 'sharp-original';
export type StockMediaType = 'image' | 'video';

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

export interface MediaProviderTestResult {
  id: StockMediaProviderId;
  name: string;
  configured: boolean;
  reachable: boolean;
  resultCount: number;
  message: string;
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

export interface YouTubeOAuthDiagnostics {
  configured: boolean;
  clientIdPresent: boolean;
  clientSecretPresent: boolean;
  clientIdFormatValid: boolean;
  clientIdMasked: string;
  redirectUri: string;
  requiredScopes: string[];
  tokenStorageMode: 'env-key-aes256gcm' | 'local-key-aes256gcm';
}

export interface OAuthErrorDetail {
  code: string;
  title: string;
  message: string;
  isTestingModeError: boolean;
  remediationSteps: string[];
}

export interface ServerConfigStatus {
  geminiConfigured: boolean;
  geminiTextModel: string;
  geminiTtsModel: string;
  ffmpegAvailable: boolean;
  ffmpegVersion: string;
  youtubeOAuthConfigured: boolean;
  youtubeOAuthDiagnostics?: YouTubeOAuthDiagnostics;
  pixabayConfigured: boolean;
  unsplashConfigured: boolean;
  mediaProviders?: MediaProviderStatusInfo[];
  mediaProviderOrder?: StockMediaProviderId[];
  workerRunning: boolean;
  oauthCallbackUrl: string;
  appUrl: string;
}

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
  | 'quality_check'
  | 'render_mp4'
  | 'user_approval'
  | 'youtube_upload'
  | 'analytics';

export interface AutonomousConfig {
  enabled: boolean;
  dailyUploadFrequency: number;
  contentType: 'shorts' | 'long' | 'both';
  preferredLanguage: StudioLanguage;
  preferredNiche: string;
  videoDuration: string;
  publishScheduleTimes: string[];
  autoPublicPublish: boolean;
  dailyMaxGeminiCalls: number;
  dailyMaxUploads: number;
  dailyBudgetUsdCap: number;
  categoryId: string;
  preferredMediaProviders?: StockMediaProviderId[];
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
  stage: PipelineStageKey | string;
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

export interface SceneMediaSource {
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
  currentStage: PipelineStageKey | string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  retryCount: number;
  maxRetries: number;
  nextRetryAt?: string;
  niche: string;
  language: StudioLanguage;
  format: VideoFormat;
  videoDuration: string;
  targetVisibility: 'public' | 'private';
  scheduledPublishAt?: string;
  contentHash?: string;
  replacesJobId?: string;
  approval?: JobApprovalState;
  stages: JobStageState[];
  artifacts: {
    topic?: string;
    researchSummary?: string;
    selectionRationale?: string;
    plannedTransition?: 'fade' | 'dissolve' | 'wipeleft' | 'slideleft';
    plannedColorGrade?: 'studio' | 'cinematic' | 'vibrant';
    keywords?: string[];
    scriptTitle?: string;
    hook?: string;
    sceneCount?: number;
    audioId?: string;
    audioUrl?: string;
    audioDurationSec?: number;
    visualProvider?: string;
    mediaSources?: SceneMediaSource[];
    appliedEffects?: string[];
    bgmPreset?: string;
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

export interface VerifiedYouTubeVideoStatus {
  verified: boolean;
  videoId: string;
  youtubeUrl: string;
  title: string;
  channelId: string;
  uploadStatus: string;
  processingStatus: string;
  privacyStatus: string;
  rejectionReason?: string;
  failureReason?: string;
  viewCount?: number;
  verifiedAt: string;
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
  date: string;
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
  recommendedFormat: VideoFormat;
  avoidTopics: string[];
}

export interface AutonomousBootstrapResponse {
  config: AutonomousConfig;
  todayUsage: DailyUsageBucket;
  analyticsInsight: AnalyticsOptimizationInsight | null;
  jobs: AutonomousJob[];
  pendingApprovalCount: number;
  rejectionHistory: RejectionHistoryEntry[];
  notifications: JobNotification[];
  youtube: {
    connected: boolean;
    needsReconnect: boolean;
    error: string | null;
    selectedChannelId: string;
    channel: YouTubeChannelInfo | null;
    channels: YouTubeChannelInfo[];
  };
}

export interface PipelineDraft {
  niche: string;
  topic: string;
  language: StudioLanguage;
  format: VideoFormat;
  script: ScriptResult | null;
  voice: VoiceResult | null;
  video: RenderedVideoResult | null;
  thumbnailDataUrl: string | null;
  seo: SeoResult | null;
}

export const YOUTUBE_CATEGORIES: { id: string; label: string }[] = [
  { id: '28', label: 'Science & Technology' },
  { id: '27', label: 'Education' },
  { id: '22', label: 'People & Blogs' },
  { id: '24', label: 'Entertainment' },
  { id: '25', label: 'News & Politics' },
  { id: '26', label: 'Howto & Style' },
  { id: '20', label: 'Gaming' },
  { id: '1', label: 'Film & Animation' },
  { id: '10', label: 'Music' },
  { id: '17', label: 'Sports' },
];
