import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import {
  ActivityLogDoc,
  AnalyticsOptimizationInsight,
  AutomationWorkflowDoc,
  AutonomousConfig,
  AutonomousJob,
  DailyUsageBucket,
  JobNotification,
  NavModule,
  OAuthErrorDetail,
  PipelineDraft,
  PublishingEntryDoc,
  RejectionHistoryEntry,
  ResearchReportDoc,
  ServerConfigStatus,
  StudioLanguage,
  StudioProject,
  UserSettings,
  VideoFormat,
  YouTubeChannelInfo,
  YouTubeVideoItem,
} from '../types/studio';
import {
  apiApproveAutonomousJob,
  apiAutonomousBootstrap,
  apiCancelAutonomousJob,
  apiDisconnectYouTube,
  apiFetchAutonomousJobs,
  apiFetchYouTubeChannel,
  apiFetchYouTubeVideos,
  apiGetYouTubeAuthUrl,
  apiMarkNotificationsRead,
  apiRejectAutonomousJob,
  apiRetryAutonomousJob,
  apiRunAnalyticsOptimizer,
  apiRunAutonomousJob,
  apiSelectYouTubeChannel,
  apiToggleAutomation,
  apiUpdateAutonomousConfig,
  apiVerifyJobOnYouTube,
  fetchConfigStatus,
  getApiOrigin,
} from '../lib/apiClient';
import { auth, signInWithGoogle, signOutUser } from '../lib/firebase';
import {
  appendActivityLog,
  createPublishingEntry,
  ensureUserSettings,
  incrementUsageCounter,
  subscribeOwnerCollection,
  subscribeUserSettings,
} from '../lib/firestoreService';

interface StudioContextValue {
  // Navigation
  activeModule: NavModule;
  setActiveModule: (module: NavModule) => void;

  // Firebase Auth & Persistence
  user: User | null;
  authReady: boolean;
  authLoading: boolean;
  loginWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;

  // Persisted Firestore data
  settings: UserSettings | null;
  projects: StudioProject[];
  reports: ResearchReportDoc[];
  workflows: AutomationWorkflowDoc[];
  publishingHistory: PublishingEntryDoc[];
  activityLogs: ActivityLogDoc[];
  logActivity: (
    module: string,
    action: string,
    status: ActivityLogDoc['status'],
    details: string
  ) => Promise<void>;
  trackUsage: (field: 'geminiCallsCount' | 'videosRenderedCount' | 'audioGeneratedCount') => Promise<void>;

  // Server Config Status
  serverConfig: ServerConfigStatus | null;
  refreshServerConfig: () => Promise<void>;

  // YouTube OAuth Session (tokens persisted & encrypted strictly server-side; legacy session token memory-only)
  ytSessionToken: string | null;
  ytChannel: YouTubeChannelInfo | null;
  ytChannels: YouTubeChannelInfo[];
  ytSelectedChannelId: string;
  ytNeedsReconnect: boolean;
  ytVideos: YouTubeVideoItem[];
  ytLoading: boolean;
  ytError: string | null;
  ytOAuthErrorDetail: OAuthErrorDetail | null;
  clearYtError: () => void;
  connectYouTube: () => Promise<void>;
  disconnectYouTube: () => Promise<void>;
  selectYouTubeChannel: (channelId: string) => Promise<void>;
  refreshYouTubeData: (overrideToken?: string) => Promise<void>;

  // Autonomous AI Engine + Approval Queue State
  autoConfig: AutonomousConfig | null;
  autoJobs: AutonomousJob[];
  pendingApprovalCount: number;
  rejectionHistory: RejectionHistoryEntry[];
  todayUsage: DailyUsageBucket | null;
  notifications: JobNotification[];
  unreadCount: number;
  analyticsInsight: AnalyticsOptimizationInsight | null;
  bootstrapLoading: boolean;
  refreshAutonomousState: () => Promise<void>;
  toggleMasterAutomation: (enabled: boolean) => Promise<void>;
  togglePublicAutoPublish: (enabled: boolean) => Promise<void>;
  saveAutonomousConfig: (patch: Partial<AutonomousConfig>) => Promise<void>;
  triggerAutonomousJob: (overrides?: {
    niche?: string;
    language?: StudioLanguage;
    format?: VideoFormat;
    videoDuration?: string;
    scheduledPublishAt?: string;
  }) => Promise<AutonomousJob | null>;
  approveJob: (
    jobId: string,
    options?: {
      publishMode?: 'now' | 'scheduled';
      scheduledFor?: string;
      title?: string;
      description?: string;
      tags?: string[];
      hashtags?: string[];
    }
  ) => Promise<AutonomousJob | null>;
  verifyJobOnYouTube: (jobId: string) => Promise<boolean>;
  rejectJob: (jobId: string, reason?: string) => Promise<boolean>;
  retryJob: (jobId: string) => Promise<void>;
  cancelJob: (jobId: string) => Promise<void>;
  runAnalyticsOptimizer: () => Promise<void>;
  markAllNotificationsRead: (notificationId?: string) => Promise<void>;

  // Cross-module pipeline working draft
  draft: PipelineDraft;
  updateDraft: (patch: Partial<PipelineDraft>) => void;

  // Toast feedback
  toast: { type: 'success' | 'error' | 'info'; message: string } | null;
  notify: (type: 'success' | 'error' | 'info', message: string) => void;
}

const StudioContext = createContext<StudioContextValue | null>(null);

export function StudioProvider({ children }: { children: React.ReactNode }) {
  const [activeModule, setActiveModule] = useState<NavModule>('dashboard');
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);

  const [settings, setSettings] = useState<UserSettings | null>(null);
  const [projects, setProjects] = useState<StudioProject[]>([]);
  const [reports, setReports] = useState<ResearchReportDoc[]>([]);
  const [workflows, setWorkflows] = useState<AutomationWorkflowDoc[]>([]);
  const [publishingHistory, setPublishingHistory] = useState<PublishingEntryDoc[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLogDoc[]>([]);

  const [serverConfig, setServerConfig] = useState<ServerConfigStatus | null>(null);
  const serverConfigRef = useRef<ServerConfigStatus | null>(null);

  const [ytSessionToken, setYtSessionToken] = useState<string | null>(null);
  const [ytChannel, setYtChannel] = useState<YouTubeChannelInfo | null>(null);
  const [ytChannels, setYtChannels] = useState<YouTubeChannelInfo[]>([]);
  const [ytSelectedChannelId, setYtSelectedChannelId] = useState('');
  const [ytNeedsReconnect, setYtNeedsReconnect] = useState(false);
  const [ytVideos, setYtVideos] = useState<YouTubeVideoItem[]>([]);
  const [ytLoading, setYtLoading] = useState(false);
  const [ytError, setYtError] = useState<string | null>(null);
  const [ytOAuthErrorDetail, setYtOAuthErrorDetail] = useState<OAuthErrorDetail | null>(null);

  const [autoConfig, setAutoConfig] = useState<AutonomousConfig | null>(null);
  const [autoJobs, setAutoJobs] = useState<AutonomousJob[]>([]);
  const [rejectionHistory, setRejectionHistory] = useState<RejectionHistoryEntry[]>([]);
  const [todayUsage, setTodayUsage] = useState<DailyUsageBucket | null>(null);
  const [notifications, setNotifications] = useState<JobNotification[]>([]);
  const [analyticsInsight, setAnalyticsInsight] = useState<AnalyticsOptimizationInsight | null>(null);
  const [bootstrapLoading, setBootstrapLoading] = useState(false);

  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);

  const [draft, setDraft] = useState<PipelineDraft>({
    niche: '',
    topic: '',
    language: 'English',
    format: '16:9',
    script: null,
    voice: null,
    video: null,
    thumbnailDataUrl: null,
    seo: null,
  });

  const toastTimerRef = useRef<number | null>(null);
  const loginBootstrappingRef = useRef(false);

  const notify = useCallback((type: 'success' | 'error' | 'info', message: string) => {
    setToast({ type, message });
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 5000);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const clearYtError = useCallback(() => {
    setYtError(null);
    setYtOAuthErrorDetail(null);
  }, []);

  const updateDraft = useCallback((patch: Partial<PipelineDraft>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
  }, []);

  const refreshServerConfig = useCallback(async () => {
    try {
      const cfg = await fetchConfigStatus();
      serverConfigRef.current = cfg;
      setServerConfig(cfg);
    } catch {
      // Keep previous config state
    }
  }, []);

  useEffect(() => {
    void refreshServerConfig();
  }, [refreshServerConfig]);

  const logActivity = useCallback(
    async (module: string, action: string, status: ActivityLogDoc['status'], details: string) => {
      if (!user) return;
      try {
        await appendActivityLog(user.uid, { module, action, status, details });
      } catch {
        // Already surfaced via handleFirestoreError logs
      }
    },
    [user]
  );

  const trackUsage = useCallback(
    async (field: 'geminiCallsCount' | 'videosRenderedCount' | 'audioGeneratedCount') => {
      if (!user || !settings) return;
      try {
        await incrementUsageCounter(user.uid, settings, field);
      } catch {
        // Non-blocking usage counter update
      }
    },
    [user, settings]
  );

  const refreshYouTubeData = useCallback(
    async (overrideToken?: string) => {
      const activeToken = overrideToken ?? ytSessionToken;
      if (!activeToken && !auth.currentUser) {
        setYtChannel(null);
        setYtChannels([]);
        setYtVideos([]);
        return;
      }
      setYtLoading(true);
      setYtError(null);
      try {
        const channelResp = await apiFetchYouTubeChannel(activeToken);
        if (!channelResp.connected || !channelResp.channel) {
          setYtChannel(null);
          setYtChannels(channelResp.channels || []);
          setYtVideos([]);
          setYtNeedsReconnect(Boolean(channelResp.needsReconnect));
          if (!auth.currentUser) setYtSessionToken(null);
          return;
        }
        setYtChannel(channelResp.channel);
        setYtChannels(channelResp.channels || [channelResp.channel]);
        setYtSelectedChannelId(channelResp.channel.id);
        setYtNeedsReconnect(false);
        setYtOAuthErrorDetail(null);
        const videosResp = await apiFetchYouTubeVideos(activeToken, 25);
        setYtVideos(videosResp.videos || []);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to fetch YouTube data.';
        setYtError(msg);
      } finally {
        setYtLoading(false);
      }
    },
    [ytSessionToken]
  );

  const refreshAutonomousState = useCallback(async () => {
    if (!auth.currentUser) return;
    setBootstrapLoading(true);
    try {
      const boot = await apiAutonomousBootstrap();
      setAutoConfig(boot.config);
      setTodayUsage(boot.todayUsage);
      setAnalyticsInsight(boot.analyticsInsight);
      setAutoJobs(boot.jobs);
      setRejectionHistory(boot.rejectionHistory || []);
      setNotifications(boot.notifications);
      setYtChannel(boot.youtube.channel);
      setYtChannels(boot.youtube.channels);
      setYtSelectedChannelId(boot.youtube.selectedChannelId);
      setYtNeedsReconnect(boot.youtube.needsReconnect);
      setYtError(boot.youtube.error);
      if (boot.youtube.connected && boot.youtube.channel) {
        setYtOAuthErrorDetail(null);
        try {
          const videosResp = await apiFetchYouTubeVideos(null, 25);
          setYtVideos(videosResp.videos || []);
        } catch {
          // Video list optional on bootstrap
        }
      } else {
        setYtVideos([]);
      }
    } catch (err) {
      console.error('Failed to bootstrap autonomous workspace:', err);
    } finally {
      setBootstrapLoading(false);
    }
  }, []);

  // Firebase Auth listener & owner-scoped Firestore + Autonomous backend restoration
  useEffect(() => {
    const unsubAuth = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (firebaseUser) {
        try {
          await ensureUserSettings(firebaseUser.uid, firebaseUser.displayName || 'Creator');
        } catch (err) {
          console.error('Failed to bootstrap user settings:', err);
        }
        if (!loginBootstrappingRef.current) {
          await refreshAutonomousState();
        }
      } else {
        setSettings(null);
        setProjects([]);
        setReports([]);
        setWorkflows([]);
        setPublishingHistory([]);
        setActivityLogs([]);
        setAutoConfig(null);
        setAutoJobs([]);
        setRejectionHistory([]);
        setTodayUsage(null);
        setNotifications([]);
        setAnalyticsInsight(null);
        setYtChannel(null);
        setYtChannels([]);
        setYtSelectedChannelId('');
        setYtNeedsReconnect(false);
        setYtVideos([]);
        setYtError(null);
        setYtOAuthErrorDetail(null);
      }
    });
    return () => unsubAuth();
  }, [refreshAutonomousState]);

  useEffect(() => {
    if (!authReady || !user) return;
    const uid = user.uid;
    const unsubs = [
      subscribeUserSettings(uid, (data) => {
        setSettings(data);
        if (data) {
          setDraft((prev) => ({
            ...prev,
            language: prev.topic ? prev.language : data.defaultLanguage,
            format: prev.topic ? prev.format : data.defaultFormat,
          }));
        }
      }),
      subscribeOwnerCollection<StudioProject>('projects', uid, setProjects, 40),
      subscribeOwnerCollection<ResearchReportDoc>('researchReports', uid, setReports, 30),
      subscribeOwnerCollection<AutomationWorkflowDoc>('workflows', uid, setWorkflows, 25),
      subscribeOwnerCollection<PublishingEntryDoc>('publishingHistory', uid, setPublishingHistory, 40),
      subscribeOwnerCollection<ActivityLogDoc>('activityLogs', uid, setActivityLogs, 40),
    ];
    return () => unsubs.forEach((u) => u());
  }, [authReady, user]);

  const syncedPublishedVideoIdsRef = useRef<Set<string>>(new Set());

  // Automatically persist confirmed YouTube uploads (video ID + URL) into Firestore publishingHistory (deduplicated)
  useEffect(() => {
    if (!user || !authReady) return;
    const existingIds = new Set(
      publishingHistory.map((p) => p.youtubeVideoId).filter(Boolean)
    );
    for (const id of existingIds) {
      syncedPublishedVideoIdsRef.current.add(id);
    }

    const newlyPublished = autoJobs.filter(
      (j) =>
        j.status === 'completed' &&
        Boolean(j.artifacts.youtubeVideoId) &&
        Boolean(j.artifacts.youtubeUrl) &&
        !syncedPublishedVideoIdsRef.current.has(j.artifacts.youtubeVideoId!)
    );

    if (newlyPublished.length === 0) return;

    for (const job of newlyPublished) {
      const ytId = job.artifacts.youtubeVideoId!;
      syncedPublishedVideoIdsRef.current.add(ytId);
      const privacy =
        job.artifacts.confirmedPrivacyStatus === 'private' ||
        job.artifacts.confirmedPrivacyStatus === 'unlisted'
          ? job.artifacts.confirmedPrivacyStatus
          : 'public';
      void createPublishingEntry(user.uid, {
        title: (job.artifacts.seoTitle || job.artifacts.scriptTitle || job.artifacts.topic || job.niche).slice(0, 150),
        description: (job.artifacts.seoDescription || '').slice(0, 5000),
        categoryId: autoConfig?.categoryId || '28',
        privacyStatus: privacy,
        scheduledAt: job.approval?.scheduledFor || '',
        status: 'published',
        youtubeVideoId: ytId,
        youtubeUrl: job.artifacts.youtubeUrl!,
        errorMessage: '',
      }).catch(() => {
        syncedPublishedVideoIdsRef.current.delete(ytId);
      });
    }
    void refreshYouTubeData();
  }, [user, authReady, autoJobs, publishingHistory, autoConfig?.categoryId, refreshYouTubeData]);

  // Live background job polling — fast 1.2s interval during active YouTube uploads for real-time progress
  const hasUploadingJobs = autoJobs.some((j) => j.status === 'uploading');
  const hasActiveJobs = autoJobs.some((j) =>
    j.status === 'queued' ||
    j.status === 'running' ||
    j.status === 'retrying' ||
    j.status === 'uploading' ||
    j.status === 'approved_scheduled'
  );

  useEffect(() => {
    if (!user || !hasActiveJobs) return;
    const pollMs = hasUploadingJobs ? 1200 : 3000;
    const timer = window.setInterval(async () => {
      try {
        const res = await apiFetchAutonomousJobs();
        setAutoJobs(res.jobs);
        setRejectionHistory(res.rejectionHistory || []);
        setTodayUsage(res.todayUsage);
        setNotifications(res.notifications);
        if (res.analyticsInsight) setAnalyticsInsight(res.analyticsInsight);
      } catch {
        // Non-fatal polling skip
      }
    }, pollMs);
    return () => window.clearInterval(timer);
  }, [user, hasActiveJobs, hasUploadingJobs]);

  const connectYouTube = useCallback(async () => {
    try {
      setYtError(null);
      setYtOAuthErrorDetail(null);
      const { url } = await apiGetYouTubeAuthUrl();
      const popup = window.open(url, 'nexora_youtube_oauth', 'width=620,height=740');
      if (!popup) {
        const blockedMsg = 'Popup was blocked by your browser. Please allow popups for this site and retry.';
        setYtError(blockedMsg);
        notify('error', blockedMsg);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to start YouTube OAuth flow.';
      setYtError(msg);
      notify('error', msg);
    }
  }, [notify]);

  const loginWithGoogle = useCallback(async () => {
    setAuthLoading(true);
    loginBootstrappingRef.current = true;
    try {
      const cred = await signInWithGoogle();
      notify('success', `Signed in as ${cred.user.displayName || cred.user.email}`);

      try {
        const boot = await apiAutonomousBootstrap();
        setAutoConfig(boot.config);
        setTodayUsage(boot.todayUsage);
        setAnalyticsInsight(boot.analyticsInsight);
        setAutoJobs(boot.jobs);
        setRejectionHistory(boot.rejectionHistory || []);
        setNotifications(boot.notifications);
        setYtChannel(boot.youtube.channel);
        setYtChannels(boot.youtube.channels);
        setYtSelectedChannelId(boot.youtube.selectedChannelId);
        setYtNeedsReconnect(boot.youtube.needsReconnect);

        if (boot.youtube.connected && boot.youtube.channel) {
          notify('info', `Restored YouTube channel: ${boot.youtube.channel.title}`);
        } else if (serverConfigRef.current?.youtubeOAuthConfigured) {
          notify('info', 'Authorizing YouTube Data & Analytics permissions for your Google account...');
          await connectYouTube();
        } else {
          notify(
            'info',
            'Signed in. Add YOUTUBE_CLIENT_ID & YOUTUBE_CLIENT_SECRET in Secrets to enable automatic YouTube channel connection.'
          );
        }
      } catch {
        // Bootstrap already retried by onAuthStateChanged
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Sign-In failed.';
      notify('error', msg);
    } finally {
      loginBootstrappingRef.current = false;
      setAuthLoading(false);
    }
  }, [notify, connectYouTube]);

  const logout = useCallback(async () => {
    try {
      // Preserve encrypted server-side YouTube tokens so subsequent logins restore the channel automatically
      setYtSessionToken(null);
      setYtChannel(null);
      setYtChannels([]);
      setYtVideos([]);
      setYtOAuthErrorDetail(null);
      await signOutUser();
      notify('info', 'Signed out of NEXORA YouTube Studio.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Sign-out failed.');
    }
  }, [notify]);

  // Listen for Google OAuth 2.0 popup postMessage callback
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const apiOrigin = getApiOrigin();
      const trustedOrigin =
        event.origin === window.location.origin || (Boolean(apiOrigin) && event.origin === apiOrigin);
      if (!trustedOrigin) {
        return;
      }
      if (event.data?.type === 'YOUTUBE_OAUTH_SUCCESS') {
        const tok = typeof event.data.sessionToken === 'string' ? event.data.sessionToken : null;
        if (tok && !auth.currentUser) {
          setYtSessionToken(tok);
        }
        setYtError(null);
        setYtOAuthErrorDetail(null);
        const count = Number(event.data.channelCount || 1);
        notify(
          'success',
          count > 1
            ? `YouTube authorized! Discovered ${count} channels — select your target channel in Channel Manager.`
            : 'YouTube account connected and encrypted securely on the backend.'
        );
        if (auth.currentUser) {
          void refreshAutonomousState();
        } else if (tok) {
          void refreshYouTubeData(tok);
        }
        void logActivity('Channel Manager', 'Connected YouTube account', 'success', `Authorized via Google OAuth 2.0 (${count} channel(s))`);
      } else if (event.data?.type === 'YOUTUBE_OAUTH_ERROR') {
        const errMsg = String(event.data.error || 'YouTube OAuth failed.');
        const detail = (event.data.detail || null) as OAuthErrorDetail | null;
        setYtError(errMsg);
        setYtOAuthErrorDetail(detail);
        notify('error', detail?.title || errMsg);
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [notify, refreshAutonomousState, refreshYouTubeData, logActivity]);

  const selectYouTubeChannel = useCallback(
    async (channelId: string) => {
      try {
        const res = await apiSelectYouTubeChannel(channelId);
        setYtSelectedChannelId(res.selectedChannelId);
        setYtChannel(res.channel);
        setYtChannels(res.channels);
        notify('success', `Active autonomous channel set to ${res.channel?.title || channelId}`);
        void refreshYouTubeData();
        await logActivity('Channel Manager', 'Selected target YouTube channel', 'success', res.channel?.title || channelId);
      } catch (err) {
        notify('error', err instanceof Error ? err.message : 'Failed to switch channel.');
      }
    },
    [notify, refreshYouTubeData, logActivity]
  );

  const disconnectYouTube = useCallback(async () => {
    try {
      await apiDisconnectYouTube(ytSessionToken);
      setYtSessionToken(null);
      setYtChannel(null);
      setYtChannels([]);
      setYtSelectedChannelId('');
      setYtNeedsReconnect(false);
      setYtVideos([]);
      setYtError(null);
      setYtOAuthErrorDetail(null);
      notify('info', 'Disconnected YouTube account and cleared stored OAuth tokens.');
      await logActivity('Channel Manager', 'Disconnected YouTube account', 'info', 'Backend OAuth tokens revoked');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Disconnect failed.');
    }
  }, [ytSessionToken, notify, logActivity]);

  const toggleMasterAutomation = useCallback(
    async (enabled: boolean) => {
      if (!user) {
        notify('error', 'Sign in with Google to activate the Autonomous Engine.');
        return;
      }
      try {
        const { config } = await apiToggleAutomation(enabled);
        setAutoConfig(config);
        notify(
          enabled ? 'success' : 'info',
          enabled
            ? `Autonomous Engine ACTIVATED. Videos will be created automatically and delivered to your Approval Dashboard. Next run: ${config.nextScheduledRunAt ? new Date(config.nextScheduledRunAt).toLocaleString() : 'Scheduled'}`
            : 'Autonomous Engine PAUSED. Scheduled jobs will not launch until re-enabled.'
        );
        await logActivity(
          'Autonomous Engine',
          enabled ? 'Enabled Autonomous Mode' : 'Paused Autonomous Mode',
          enabled ? 'success' : 'info',
          `Schedule: ${config.publishScheduleTimes.join(', ')} UTC`
        );
      } catch (err) {
        notify('error', err instanceof Error ? err.message : 'Failed to toggle automation.');
      }
    },
    [user, notify, logActivity]
  );

  const togglePublicAutoPublish = useCallback(
    async (enabled: boolean) => {
      if (!user) {
        notify('error', 'Sign in with Google to update publishing settings.');
        return;
      }
      try {
        const { config } = await apiUpdateAutonomousConfig({ autoPublicPublish: enabled });
        setAutoConfig(config);
        notify(
          enabled ? 'success' : 'info',
          enabled
            ? 'Public Publishing Mode ON — approved videos publish as PUBLIC via YouTube Data API v3.'
            : 'Public Auto-Publishing paused — approved videos stay queued until enabled.'
        );
      } catch (err) {
        notify('error', err instanceof Error ? err.message : 'Failed to update publishing switch.');
      }
    },
    [user, notify]
  );

  const saveAutonomousConfig = useCallback(
    async (patch: Partial<AutonomousConfig>) => {
      if (!user) {
        notify('error', 'Sign in with Google to save autonomous settings.');
        return;
      }
      try {
        const { config } = await apiUpdateAutonomousConfig(patch);
        setAutoConfig(config);
        notify('success', 'Autonomous engine settings saved.');
        await logActivity(
          'Autonomous Engine',
          'Updated Autonomous Config',
          'success',
          `${config.preferredNiche} · ${config.preferredLanguage} · ${config.contentType}`
        );
      } catch (err) {
        notify('error', err instanceof Error ? err.message : 'Failed to save autonomous settings.');
      }
    },
    [user, notify, logActivity]
  );

  const triggerAutonomousJob = useCallback(
    async (overrides?: {
      niche?: string;
      language?: StudioLanguage;
      format?: VideoFormat;
      videoDuration?: string;
      scheduledPublishAt?: string;
    }) => {
      if (!user) {
        notify('error', 'Sign in with Google to launch an autonomous pipeline job.');
        return null;
      }
      try {
        const { job } = await apiRunAutonomousJob(overrides);
        setAutoJobs((prev) => [job, ...prev.filter((j) => j.id !== job.id)]);
        notify(
          'success',
          `Autonomous production started (${job.format} · ${job.language}). Once finished, it will appear in Approval Dashboard for your APPROVE or REJECT.`
        );
        await logActivity('Autonomous Engine', 'Started autonomous video creation', 'info', `${job.niche} (${job.id})`);
        return job;
      } catch (err) {
        notify('error', err instanceof Error ? err.message : 'Unable to launch autonomous job.');
        return null;
      }
    },
    [user, notify, logActivity]
  );

  const approveJob = useCallback(
    async (
      jobId: string,
      options?: {
        publishMode?: 'now' | 'scheduled';
        scheduledFor?: string;
        title?: string;
        description?: string;
        tags?: string[];
        hashtags?: string[];
      }
    ) => {
      if (!user) {
        notify('error', 'Sign in with Google to approve videos.');
        return null;
      }
      try {
        const { job } = await apiApproveAutonomousJob(jobId, options);
        setAutoJobs((prev) => prev.map((j) => (j.id === job.id ? job : j)));
        notify(
          'success',
          options?.publishMode === 'scheduled'
            ? `Video approved and scheduled for PUBLIC release at ${job.approval?.scheduledFor ? new Date(job.approval.scheduledFor).toLocaleString() : 'next slot'}.`
            : 'Video approved! Uploading PUBLIC to YouTube via Data API v3...'
        );
        await logActivity(
          'Approval Dashboard',
          options?.publishMode === 'scheduled' ? 'Approved & Scheduled (PUBLIC)' : 'Approved & Uploading (PUBLIC)',
          'success',
          job.artifacts.seoTitle || job.artifacts.topic || job.id
        );
        return job;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to approve video.';
        notify('error', msg);
        return null;
      }
    },
    [user, notify, logActivity]
  );

  const verifyJobOnYouTube = useCallback(
    async (jobId: string) => {
      if (!user) {
        notify('error', 'Sign in with Google to verify YouTube uploads.');
        return false;
      }
      try {
        const res = await apiVerifyJobOnYouTube(jobId);
        setAutoJobs((prev) => prev.map((j) => (j.id === res.job.id ? res.job : j)));
        if (res.verification.verified) {
          notify(
            'success',
            `Verified via YouTube API: ${res.verification.videoId} is ${(res.verification.privacyStatus || 'public').toUpperCase()} (${res.verification.processingStatus}).`
          );
          return true;
        }
        notify('error', `Video ${res.verification.videoId} was not found on YouTube API.`);
        return false;
      } catch (err) {
        notify('error', err instanceof Error ? err.message : 'YouTube API verification failed.');
        return false;
      }
    },
    [user, notify]
  );

  const rejectJob = useCallback(
    async (jobId: string, reason?: string) => {
      if (!user) {
        notify('error', 'Sign in with Google to reject videos.');
        return false;
      }
      try {
        const res = await apiRejectAutonomousJob(jobId, reason);
        setAutoJobs((prev) => {
          const updated = prev.map((j) => (j.id === res.rejectedJob.id ? res.rejectedJob : j));
          return res.replacementJob
            ? [res.replacementJob, ...updated.filter((j) => j.id !== res.replacementJob!.id)]
            : updated;
        });
        setRejectionHistory(res.rejectionHistory || []);
        notify(
          'info',
          res.replacementJob
            ? `Video rejected & logged. Replacement job ${res.replacementJob.id} is automatically researching a fresh topic.`
            : `Video rejected & logged. ${res.replacementError || ''}`
        );
        await logActivity(
          'Approval Dashboard',
          'Rejected video & started replacement',
          'warning',
          `${res.rejectedJob.artifacts.seoTitle || res.rejectedJob.id}${res.replacementJob ? ` → ${res.replacementJob.id}` : ''}`
        );
        return true;
      } catch (err) {
        notify('error', err instanceof Error ? err.message : 'Unable to reject video.');
        return false;
      }
    },
    [user, notify, logActivity]
  );

  const retryJob = useCallback(
    async (jobId: string) => {
      try {
        const { job } = await apiRetryAutonomousJob(jobId);
        setAutoJobs((prev) => prev.map((j) => (j.id === job.id ? job : j)));
        notify('info', `Retrying job ${job.id} from failed stage.`);
      } catch (err) {
        notify('error', err instanceof Error ? err.message : 'Retry failed.');
      }
    },
    [notify]
  );

  const cancelJob = useCallback(
    async (jobId: string) => {
      try {
        const { job } = await apiCancelAutonomousJob(jobId);
        setAutoJobs((prev) => prev.map((j) => (j.id === job.id ? job : j)));
        notify('info', `Cancelled job ${job.id}.`);
      } catch (err) {
        notify('error', err instanceof Error ? err.message : 'Cancel failed.');
      }
    },
    [notify]
  );

  const runAnalyticsOptimizer = useCallback(async () => {
    if (!user) {
      notify('error', 'Sign in with Google to run the Analytics Optimization Agent.');
      return;
    }
    try {
      const res = await apiRunAnalyticsOptimizer();
      if (!res.available || !res.insight) {
        notify('info', res.summary || 'Connect your YouTube channel to run analytics optimization.');
        return;
      }
      setAnalyticsInsight(res.insight);
      notify('success', 'Analytics Agent updated next-content optimization directives.');
      await logActivity(
        'Analytics Agent',
        'Computed next-content strategy',
        'success',
        res.summary || 'Channel performance analyzed.'
      );
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Analytics optimization failed.');
    }
  }, [user, notify, logActivity]);

  const markAllNotificationsRead = useCallback(async (notificationId?: string) => {
    try {
      await apiMarkNotificationsRead(notificationId);
      setNotifications((prev) =>
        prev.map((n) => (!notificationId || n.id === notificationId ? { ...n, read: true } : n))
      );
    } catch {
      // Ignore transient failure
    }
  }, []);

  const unreadCount = notifications.filter((n) => !n.read).length;
  const pendingApprovalCount = autoJobs.filter((j) => j.status === 'awaiting_approval').length;

  return (
    <StudioContext.Provider
      value={{
        activeModule,
        setActiveModule,
        user,
        authReady,
        authLoading,
        loginWithGoogle,
        logout,
        settings,
        projects,
        reports,
        workflows,
        publishingHistory,
        activityLogs,
        logActivity,
        trackUsage,
        serverConfig,
        refreshServerConfig,
        ytSessionToken,
        ytChannel,
        ytChannels,
        ytSelectedChannelId,
        ytNeedsReconnect,
        ytVideos,
        ytLoading,
        ytError,
        ytOAuthErrorDetail,
        clearYtError,
        connectYouTube,
        disconnectYouTube,
        selectYouTubeChannel,
        refreshYouTubeData,
        autoConfig,
        autoJobs,
        pendingApprovalCount,
        rejectionHistory,
        todayUsage,
        notifications,
        unreadCount,
        analyticsInsight,
        bootstrapLoading,
        refreshAutonomousState,
        toggleMasterAutomation,
        togglePublicAutoPublish,
        saveAutonomousConfig,
        triggerAutonomousJob,
        approveJob,
        verifyJobOnYouTube,
        rejectJob,
        retryJob,
        cancelJob,
        runAnalyticsOptimizer,
        markAllNotificationsRead,
        draft,
        updateDraft,
        toast,
        notify,
      }}
    >
      {children}
    </StudioContext.Provider>
  );
}

export function useStudio(): StudioContextValue {
  const ctx = useContext(StudioContext);
  if (!ctx) throw new Error('useStudio must be used inside StudioProvider');
  return ctx;
}
