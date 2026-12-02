import dotenv from 'dotenv';
dotenv.config();

import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { fileURLToPath } from 'url';
import { runAnalyticsOptimizationAgent } from './server/agents.ts';
import { type AuthedRequest, optionalFirebaseAuth, requireFirebaseAuth } from './server/auth.ts';
import {
  formatGeminiError,
  GEMINI_TEXT_MODEL,
  GEMINI_TTS_MODEL,
  generateSeoMetadata,
  generateThumbnailConcepts,
  generateVoiceNarration,
  generateYouTubeScript,
  isGeminiConfigured,
  runContentResearch,
} from './server/gemini.ts';
import {
  checkFfmpegStatus,
  ensureMediaDir,
  MEDIA_DIR,
  renderVideoWithFFmpeg,
  resolveSafeMediaPath,
} from './server/media.ts';
import {
  getMonitoringSnapshot,
  recordServerError,
  requestMetricsMiddleware,
} from './server/monitor.ts';
import {
  type AutonomousConfig,
  computeContentHash,
  getOrCreateUserState,
  getStorageDiagnostics,
  getTodayUsage,
  listJobsForUser,
  listNotificationsForUser,
  listPendingApprovalJobsForUser,
  markNotificationsRead,
  updateUserState,
} from './server/store.ts';
import {
  ALL_STOCK_PROVIDERS,
  getMediaProvidersStatus,
  isPixabayConfigured,
  isUnsplashConfigured,
  sanitizeProviderOrder,
  searchStockMedia,
  type StockMediaProviderId,
  testConfiguredMediaProviders,
} from './server/mediaProviders.ts';
import {
  approveAutonomousJob,
  cancelAutonomousJob,
  computeNextScheduledRunIso,
  enqueueAutonomousJob,
  isWorkerRunning,
  rejectAutonomousJob,
  retryAutonomousJob,
  startAutonomousWorker,
  stopAutonomousWorker,
  verifyUploadedJobOnYouTube,
} from './server/worker.ts';
import {
  buildYouTubeAuthUrl,
  type ClassifiedOAuthError,
  classifyOAuthError,
  consumeOAuthStateOrigin,
  disconnectUserYouTube,
  exchangeYouTubeAuthCode,
  fetchMyYouTubeChannel,
  fetchMyYouTubeVideos,
  fetchYouTubeAnalyticsReport,
  getAllowedOrigins,
  getAppBaseUrl,
  getYouTubeCallbackUrl,
  getYouTubeOAuthDiagnostics,
  isAllowedOrigin,
  isYouTubeOAuthConfigured,
  resolveYouTubeAccessToken,
  selectUserYouTubeChannel,
  updateYouTubeVideoMetadata,
  uploadVideoToYouTube,
} from './server/youtube.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

ensureMediaDir();

const upload = multer({
  dest: MEDIA_DIR,
  limits: {
    fileSize: 150 * 1024 * 1024,
  },
});

function getLegacyYouTubeSession(req: Request): string | undefined {
  const header = req.headers['x-youtube-session'];
  if (typeof header === 'string' && /^[a-f0-9]{64}$/.test(header.trim())) {
    return header.trim();
  }
  return undefined;
}

function getRequestOrigin(req: Request): string {
  const rawProto = (req.headers['x-forwarded-proto'] as string)?.split(',')[0]?.trim().toLowerCase() || req.protocol;
  const proto = rawProto === 'https' || rawProto === 'http' ? rawProto : 'http';
  const rawHost =
    (req.headers['x-forwarded-host'] as string)?.split(',')[0]?.trim() ||
    req.get('host') ||
    'localhost:3000';
  const host = /^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(rawHost) ? rawHost : 'localhost:3000';
  return `${proto}://${host}`;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function createRateLimiter(maxRequests: number, windowMs: number, label: string) {
  const buckets = new Map<string, number[]>();
  return (req: Request, res: Response, next: () => void) => {
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const cutoff = now - windowMs;
    const recent = (buckets.get(key) || []).filter((ts) => ts > cutoff);
    if (recent.length >= maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        error: `Too many ${label} requests. Please wait ${retryAfterSec}s and try again.`,
      });
    }
    recent.push(now);
    buckets.set(key, recent);
    if (buckets.size > 500) {
      for (const [ipKey, list] of buckets.entries()) {
        if (list.every((ts) => ts <= cutoff)) buckets.delete(ipKey);
      }
    }
    next();
  };
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Safe HTTP security headers (intentionally omits X-Frame-Options to preserve iframe embeds)
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  // Strict allowlist CORS for API & OAuth endpoints (supports Vercel frontend + persistent backend)
  app.use(['/api', '/auth'], (req: Request, res: Response, next: NextFunction) => {
    const reqOrigin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    const serverOrigin = getRequestOrigin(req);
    res.setHeader('Vary', 'Origin');
    if (reqOrigin && isAllowedOrigin(reqOrigin, serverOrigin)) {
      res.setHeader('Access-Control-Allow-Origin', new URL(reqOrigin).origin);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-YouTube-Session');
      res.setHeader('Access-Control-Max-Age', '600');
    }
    if (req.method === 'OPTIONS') {
      if (reqOrigin && !isAllowedOrigin(reqOrigin, serverOrigin)) {
        return res.status(403).json({ error: 'Origin not allowed by CORS policy.' });
      }
      return res.status(204).end();
    }
    next();
  });

  app.use(requestMetricsMiddleware);
  app.use(express.json({ limit: '50mb' }));
  app.use(express.urlencoded({ extended: true, limit: '50mb' }));

  const aiRateLimiter = createRateLimiter(30, 60_000, 'AI generation');
  const renderRateLimiter = createRateLimiter(10, 60_000, 'FFmpeg render');

  // Start persistent autonomous background worker & recover interrupted jobs
  startAutonomousWorker();

  // --- Health, Readiness & Monitoring Probes ---
  app.get('/api/health', async (_req: Request, res: Response) => {
    const [ffmpeg, storage, monitoring] = await Promise.all([
      checkFfmpegStatus(),
      Promise.resolve(getStorageDiagnostics()),
      Promise.resolve(getMonitoringSnapshot()),
    ]);
    res.json({
      ok: true,
      service: 'nexora-youtube-studio',
      environment: monitoring.environment,
      uptimeSec: monitoring.uptimeSec,
      memoryMb: monitoring.memoryMb,
      workerRunning: isWorkerRunning(),
      worker: {
        running: isWorkerRunning(),
        lastHeartbeatAt: monitoring.worker.lastHeartbeatAt,
        tickCount: monitoring.worker.tickCount,
      },
      storage: {
        writable: storage.writable,
        customVolumeConfigured: storage.customVolumeConfigured,
        backupExists: storage.backupExists,
        jobCount: storage.jobCount,
        userCount: storage.userCount,
      },
      ffmpeg: {
        available: ffmpeg.available,
        version: ffmpeg.version,
      },
      monitoring: {
        totalRequests: monitoring.requests.total,
        status5xx: monitoring.requests.status5xx,
        recentErrorCount: monitoring.recentErrorCount,
      },
    });
  });

  app.get('/api/ready', async (_req: Request, res: Response) => {
    const ffmpeg = await checkFfmpegStatus();
    const storage = getStorageDiagnostics();
    const issues: string[] = [];
    if (!storage.writable) issues.push('Persistent data directory is not writable.');
    if (!isWorkerRunning()) issues.push('Autonomous background worker is not running.');
    if (!ffmpeg.available) issues.push('FFmpeg binary is not available on PATH.');
    if (!isGeminiConfigured()) issues.push('GEMINI_API_KEY is not configured.');

    const ready = issues.length === 0;
    return res.status(ready ? 200 : 503).json({
      ready,
      service: 'nexora-youtube-studio',
      checks: {
        storageWritable: storage.writable,
        workerRunning: isWorkerRunning(),
        ffmpegAvailable: ffmpeg.available,
        geminiConfigured: isGeminiConfigured(),
        youtubeOAuthConfigured: isYouTubeOAuthConfigured(),
      },
      issues,
    });
  });

  app.get('/api/monitoring/status', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    const ffmpeg = await checkFfmpegStatus();
    const storage = getStorageDiagnostics();
    const monitoring = getMonitoringSnapshot();
    const origin = getRequestOrigin(req);
    return res.json({
      service: 'nexora-youtube-studio',
      monitoring,
      storage: {
        customVolumeConfigured: storage.customVolumeConfigured,
        writable: storage.writable,
        stateFileExists: storage.stateFileExists,
        stateFileBytes: storage.stateFileBytes,
        backupExists: storage.backupExists,
        userCount: storage.userCount,
        jobCount: storage.jobCount,
        tokenEncryptionMode: storage.tokenEncryptionMode,
      },
      ffmpeg,
      corsAllowedOrigins: getAllowedOrigins(origin),
      oauth: getYouTubeOAuthDiagnostics(origin),
    });
  });

  app.get('/api/config/status', async (req: Request, res: Response) => {
    const ffmpeg = await checkFfmpegStatus();
    const origin = getRequestOrigin(req);
    const mediaStatus = getMediaProvidersStatus();
    const oauthDiag = getYouTubeOAuthDiagnostics(origin);
    res.json({
      geminiConfigured: isGeminiConfigured(),
      geminiTextModel: GEMINI_TEXT_MODEL,
      geminiTtsModel: GEMINI_TTS_MODEL,
      ffmpegAvailable: ffmpeg.available,
      ffmpegVersion: ffmpeg.version,
      youtubeOAuthConfigured: isYouTubeOAuthConfigured(),
      youtubeOAuthDiagnostics: oauthDiag,
      pixabayConfigured: isPixabayConfigured(),
      unsplashConfigured: isUnsplashConfigured(),
      mediaProviders: mediaStatus.providers,
      mediaProviderOrder: mediaStatus.activeOrder,
      workerRunning: isWorkerRunning(),
      oauthCallbackUrl: getYouTubeCallbackUrl(origin),
      appUrl: getAppBaseUrl(origin),
    });
  });

  app.get('/api/youtube/oauth/diagnostics', (req: Request, res: Response) => {
    return res.json(getYouTubeOAuthDiagnostics(getRequestOrigin(req)));
  });

  // --- Configurable Stock Media Endpoints (Pixabay Primary + Unsplash Fallback; Keys Server-Side) ---
  app.get('/api/media/providers/status', optionalFirebaseAuth, (req: AuthedRequest, res: Response) => {
    const userOrder = req.authUser
      ? getOrCreateUserState(req.authUser.uid, req.authUser.email).config.preferredMediaProviders
      : undefined;
    return res.json(getMediaProvidersStatus(userOrder));
  });

  app.post('/api/media/providers/test', optionalFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const userOrder = req.authUser
        ? getOrCreateUserState(req.authUser.uid, req.authUser.email).config.preferredMediaProviders
        : undefined;
      const results = await testConfiguredMediaProviders(userOrder);
      return res.json({ results });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to verify media providers.',
      });
    }
  });

  app.get('/api/media/stock/search', optionalFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const query = String(req.query.query || '').trim().slice(0, 100);
      if (!query) {
        return res.status(400).json({ error: 'Search query is required.' });
      }
      const orientation = req.query.orientation === 'portrait' ? 'portrait' : 'landscape';
      const rawMediaType = String(req.query.mediaType || 'image').trim().toLowerCase();
      const mediaType: 'image' | 'video' | 'all' =
        rawMediaType === 'video' || rawMediaType === 'all' ? rawMediaType : 'image';
      const limit = Math.max(1, Math.min(12, Number(req.query.limit) || 6));
      const requestedProvider = String(req.query.provider || '').trim().toLowerCase();
      const specificProvider = ALL_STOCK_PROVIDERS.includes(requestedProvider as StockMediaProviderId)
        ? (requestedProvider as StockMediaProviderId)
        : undefined;

      const userOrder = req.authUser
        ? getOrCreateUserState(req.authUser.uid, req.authUser.email).config.preferredMediaProviders
        : undefined;

      const result = await searchStockMedia({
        query,
        orientation,
        mediaType,
        preferredOrder: userOrder,
        specificProvider,
        limit,
      });
      return res.json(result);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Stock media search failed.',
      });
    }
  });

  // --- Media Serving (Confined to MEDIA_DIR) ---
  app.get('/api/media/:filename', (req: Request, res: Response) => {
    try {
      const filename = String(req.params.filename || '');
      const fullPath = resolveSafeMediaPath(filename);
      if (!fs.existsSync(fullPath)) {
        return res.status(404).json({ error: 'Media asset not found or expired.' });
      }
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('Cache-Control', 'private, max-age=3600');
      if (req.query.download === '1') {
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      }
      return res.sendFile(fullPath);
    } catch {
      return res.status(400).json({ error: 'Invalid media filename.' });
    }
  });

  // --- Autonomous AI Operating System Routes (Firebase Auth Verified) ---
  app.get('/api/autonomous/bootstrap', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const uid = req.authUser!.uid;
      const email = req.authUser!.email;
      const userState = getOrCreateUserState(uid, email);

      let youtubeConnected = false;
      let activeChannel = null;
      let channels = userState.youtubeAuth?.channels || [];
      let needsReconnect = userState.youtubeAuth?.needsReconnect || false;
      let youtubeError = userState.youtubeAuth?.lastError || null;

      if (userState.youtubeAuth) {
        try {
          const resolved = await resolveYouTubeAccessToken({ firebaseUid: uid });
          const live = await fetchMyYouTubeChannel(
            resolved.accessToken,
            resolved.selectedChannelId,
            uid
          );
          youtubeConnected = true;
          activeChannel = live.channel;
          channels = live.channels;
          needsReconnect = false;
          youtubeError = null;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String((err as { message?: string })?.message || '');
          if (msg === 'SESSION_EXPIRED') {
            needsReconnect = true;
            youtubeError = 'YouTube authorization expired. Reconnect to resume autonomous uploads.';
          } else if (channels.length > 0) {
            youtubeConnected = true;
            activeChannel =
              channels.find((c) => c.id === userState.youtubeAuth?.selectedChannelId) || channels[0];
          }
        }
      }

      const refreshedState = getOrCreateUserState(uid, email);
      return res.json({
        config: refreshedState.config,
        todayUsage: getTodayUsage(refreshedState),
        analyticsInsight: refreshedState.analyticsInsight,
        jobs: listJobsForUser(uid, 35),
        pendingApprovalCount: listPendingApprovalJobsForUser(uid).length,
        rejectionHistory: refreshedState.rejectionHistory || [],
        notifications: listNotificationsForUser(uid, 30),
        youtube: {
          connected: youtubeConnected,
          needsReconnect,
          error: youtubeError,
          selectedChannelId: refreshedState.youtubeAuth?.selectedChannelId || '',
          channel: activeChannel,
          channels,
        },
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load autonomous workspace state.',
      });
    }
  });

  app.put('/api/autonomous/config', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    try {
      const uid = req.authUser!.uid;
      const body = req.body as Partial<AutonomousConfig>;

      const updated = updateUserState(
        uid,
        (u) => {
          const cfg = u.config;
          if (typeof body.enabled === 'boolean') cfg.enabled = body.enabled;
          if (body.dailyUploadFrequency !== undefined) {
            cfg.dailyUploadFrequency = Math.max(1, Math.min(5, Math.round(Number(body.dailyUploadFrequency) || 1)));
          }
          if (body.contentType && ['shorts', 'long', 'both'].includes(body.contentType)) {
            cfg.contentType = body.contentType;
          }
          if (
            body.preferredLanguage &&
            ['English', 'Hindi', 'Marathi'].includes(body.preferredLanguage)
          ) {
            cfg.preferredLanguage = body.preferredLanguage;
          }
          if (typeof body.preferredNiche === 'string' && body.preferredNiche.trim()) {
            cfg.preferredNiche = body.preferredNiche.trim().slice(0, 120);
          }
          if (typeof body.videoDuration === 'string' && body.videoDuration.trim()) {
            cfg.videoDuration = body.videoDuration.trim().slice(0, 48);
          }
          if (Array.isArray(body.publishScheduleTimes)) {
            const validTimes = body.publishScheduleTimes
              .map((t) => String(t).trim())
              .filter((t) => /^\d{2}:\d{2}$/.test(t))
              .slice(0, 5);
            if (validTimes.length > 0) cfg.publishScheduleTimes = validTimes;
          }
          if (typeof body.autoPublicPublish === 'boolean') {
            cfg.autoPublicPublish = body.autoPublicPublish;
          }
          if (body.dailyMaxGeminiCalls !== undefined) {
            cfg.dailyMaxGeminiCalls = Math.max(10, Math.min(200, Math.round(Number(body.dailyMaxGeminiCalls) || 40)));
          }
          if (body.dailyMaxUploads !== undefined) {
            cfg.dailyMaxUploads = Math.max(1, Math.min(10, Math.round(Number(body.dailyMaxUploads) || 3)));
          }
          if (body.dailyBudgetUsdCap !== undefined) {
            cfg.dailyBudgetUsdCap = Math.max(0, Math.min(100, Number(body.dailyBudgetUsdCap) || 0));
          }
          if (typeof body.categoryId === 'string' && /^\d{1,3}$/.test(body.categoryId.trim())) {
            cfg.categoryId = body.categoryId.trim();
          }
          if (Array.isArray(body.preferredMediaProviders) && body.preferredMediaProviders.length > 0) {
            cfg.preferredMediaProviders = sanitizeProviderOrder(body.preferredMediaProviders);
          }
          cfg.nextScheduledRunAt = computeNextScheduledRunIso(cfg);
          cfg.updatedAt = new Date().toISOString();
        },
        req.authUser!.email
      );

      return res.json({ config: updated.config });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update automation configuration.',
      });
    }
  });

  app.post('/api/autonomous/toggle', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.authUser!.uid;
    const enabled = Boolean(req.body?.enabled);
    const updated = updateUserState(
      uid,
      (u) => {
        u.config.enabled = enabled;
        u.config.nextScheduledRunAt = computeNextScheduledRunIso(u.config);
        u.config.updatedAt = new Date().toISOString();
      },
      req.authUser!.email
    );
    return res.json({ config: updated.config });
  });

  app.get('/api/autonomous/jobs', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.authUser!.uid;
    const userState = getOrCreateUserState(uid, req.authUser!.email);
    return res.json({
      jobs: listJobsForUser(uid, 35),
      pendingApprovalCount: listPendingApprovalJobsForUser(uid).length,
      rejectionHistory: userState.rejectionHistory || [],
      todayUsage: getTodayUsage(userState),
      notifications: listNotificationsForUser(uid, 30),
      analyticsInsight: userState.analyticsInsight,
    });
  });

  app.post('/api/autonomous/jobs/run', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    try {
      const uid = req.authUser!.uid;
      const format =
        req.body?.format === '9:16' || req.body?.format === '16:9' ? req.body.format : undefined;
      const language = ['English', 'Hindi', 'Marathi'].includes(req.body?.language)
        ? req.body.language
        : undefined;
      const job = enqueueAutonomousJob(uid, 'manual', {
        niche: typeof req.body?.niche === 'string' && req.body.niche.trim() ? req.body.niche.trim() : undefined,
        language,
        format,
        videoDuration: typeof req.body?.videoDuration === 'string' ? req.body.videoDuration : undefined,
        scheduledPublishAt:
          typeof req.body?.scheduledPublishAt === 'string' && req.body.scheduledPublishAt.trim()
            ? req.body.scheduledPublishAt.trim()
            : undefined,
      });
      return res.json({ job });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to start autonomous job.',
      });
    }
  });

  // --- MANDATORY APPROVAL DASHBOARD ACTIONS ---
  app.post('/api/autonomous/jobs/:jobId/approve', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    try {
      const jobId = String(req.params.jobId || '').trim();
      const publishMode = req.body?.publishMode === 'scheduled' ? 'scheduled' : 'now';
      const scheduledFor =
        typeof req.body?.scheduledFor === 'string' && req.body.scheduledFor.trim()
          ? req.body.scheduledFor.trim()
          : undefined;
      const job = approveAutonomousJob(req.authUser!.uid, jobId, {
        publishMode,
        scheduledFor,
        title: typeof req.body?.title === 'string' ? req.body.title : undefined,
        description: typeof req.body?.description === 'string' ? req.body.description : undefined,
        tags: Array.isArray(req.body?.tags) ? req.body.tags.map(String) : undefined,
        hashtags: Array.isArray(req.body?.hashtags) ? req.body.hashtags.map(String) : undefined,
      });
      return res.json({ job });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to approve video for YouTube upload.',
      });
    }
  });

  app.post('/api/autonomous/jobs/:jobId/verify-youtube', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const jobId = String(req.params.jobId || '').trim();
      const result = await verifyUploadedJobOnYouTube(req.authUser!.uid, jobId);
      return res.json(result);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : String((err as { message?: string })?.message || 'Unable to verify video via YouTube API.');
      const status = msg === 'NOT_CONNECTED' || msg === 'SESSION_EXPIRED' ? 401 : 400;
      return res.status(status).json({ error: msg });
    }
  });

  app.post('/api/autonomous/jobs/:jobId/reject', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    try {
      const jobId = String(req.params.jobId || '').trim();
      const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;
      const result = rejectAutonomousJob(req.authUser!.uid, jobId, reason);
      const userState = getOrCreateUserState(req.authUser!.uid);
      return res.json({
        ...result,
        rejectionHistory: userState.rejectionHistory || [],
      });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to reject video.',
      });
    }
  });

  app.post('/api/autonomous/jobs/:jobId/retry', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    try {
      const job = retryAutonomousJob(req.authUser!.uid, String(req.params.jobId || ''));
      return res.json({ job });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Retry failed.' });
    }
  });

  app.post('/api/autonomous/jobs/:jobId/cancel', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    try {
      const job = cancelAutonomousJob(req.authUser!.uid, String(req.params.jobId || ''));
      return res.json({ job });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Cancel failed.' });
    }
  });

  app.post('/api/autonomous/analytics/optimize', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const result = await runAnalyticsOptimizationAgent(req.authUser!.uid);
      return res.json(result);
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      return res.status(status).json({ error: message });
    }
  });

  app.post('/api/autonomous/notifications/read', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    const id = typeof req.body?.notificationId === 'string' ? req.body.notificationId : undefined;
    markNotificationsRead(req.authUser!.uid, id);
    return res.json({ ok: true });
  });

  // --- Studio AI Endpoints (Server-Side Free-Tier Gemini + Rate Limited) ---
  app.use('/api/ai', aiRateLimiter);

  app.post('/api/ai/research', async (req: Request, res: Response) => {
    try {
      const niche = String(req.body?.niche || '').trim().slice(0, 120);
      const language = String(req.body?.language || 'English').trim();
      const focusQuery = String(req.body?.focusQuery || '').trim().slice(0, 200);
      if (!niche) {
        return res.status(400).json({ error: 'Please enter a niche or topic to research.' });
      }
      const result = await runContentResearch({ niche, language, focusQuery });
      return res.json(result);
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      return res.status(status).json({ error: message });
    }
  });

  app.post('/api/ai/script', async (req: Request, res: Response) => {
    try {
      const topic = String(req.body?.topic || '').trim().slice(0, 240);
      const niche = String(req.body?.niche || '').trim().slice(0, 120);
      const language = String(req.body?.language || 'English').trim();
      const durationLabel = String(req.body?.durationLabel || '5 minutes').trim().slice(0, 40);
      const style = String(req.body?.style || 'Documentary Explainer').trim().slice(0, 60);
      const format = req.body?.format === '9:16' ? '9:16' : '16:9';
      if (!topic) {
        return res.status(400).json({ error: 'Please provide a video topic.' });
      }
      const result = await generateYouTubeScript({
        topic,
        niche,
        language,
        durationLabel,
        style,
        format,
      });
      return res.json(result);
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      return res.status(status).json({ error: message });
    }
  });

  app.post('/api/ai/voice', async (req: Request, res: Response) => {
    try {
      const text = String(req.body?.text || '').trim();
      const language = String(req.body?.language || 'English').trim();
      const voiceName = String(req.body?.voiceName || 'Kore').trim();
      const stylePrompt = String(req.body?.stylePrompt || 'Clear, engaging YouTube narrator').trim().slice(0, 160);
      if (!text) {
        return res.status(400).json({ error: 'Please enter narration text to synthesize.' });
      }
      const result = await generateVoiceNarration({ text, language, voiceName, stylePrompt });
      return res.json(result);
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      return res.status(status).json({ error: message });
    }
  });

  app.post('/api/ai/thumbnail-concepts', async (req: Request, res: Response) => {
    try {
      const topic = String(req.body?.topic || '').trim().slice(0, 200);
      const niche = String(req.body?.niche || '').trim().slice(0, 120);
      const language = String(req.body?.language || 'English').trim();
      if (!topic) {
        return res.status(400).json({ error: 'Please enter a video title or topic.' });
      }
      const concepts = await generateThumbnailConcepts({ topic, niche, language });
      return res.json({ concepts });
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      return res.status(status).json({ error: message });
    }
  });

  app.post('/api/ai/seo', async (req: Request, res: Response) => {
    try {
      const topic = String(req.body?.topic || '').trim().slice(0, 200);
      const niche = String(req.body?.niche || '').trim().slice(0, 120);
      const language = String(req.body?.language || 'English').trim();
      const scriptExcerpt = String(req.body?.scriptExcerpt || '').trim().slice(0, 2500);
      if (!topic) {
        return res.status(400).json({ error: 'Please provide a video topic for SEO optimization.' });
      }
      const result = await generateSeoMetadata({ topic, niche, language, scriptExcerpt });
      return res.json(result);
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      return res.status(status).json({ error: message });
    }
  });

  // --- FFmpeg Video Creator Endpoint (Rate Limited) ---
  app.post(
    '/api/video/render',
    renderRateLimiter,
    upload.fields([
      { name: 'voiceFile', maxCount: 1 },
      { name: 'bgmFile', maxCount: 1 },
    ]),
    async (req: Request, res: Response) => {
      const files = req.files as Record<string, Express.Multer.File[]> | undefined;
      const uploadedVoice = files?.voiceFile?.[0];
      const uploadedBgm = files?.bgmFile?.[0];

      try {
        const rawPayload = typeof req.body?.payload === 'string' ? JSON.parse(req.body.payload) : req.body;
        const scenes = Array.isArray(rawPayload?.scenes) ? rawPayload.scenes : [];
        const format = rawPayload?.format === '9:16' ? '9:16' : '16:9';
        const transition = ['fade', 'wipeleft', 'slideleft', 'dissolve', 'none'].includes(rawPayload?.transition)
          ? rawPayload.transition
          : 'fade';
        const bgmPreset = ['none', 'ambient_pad', 'lo_fi_pulse', 'cinematic_drone'].includes(rawPayload?.bgmPreset)
          ? rawPayload.bgmPreset
          : 'ambient_pad';

        const rendered = await renderVideoWithFFmpeg({
          scenes,
          format,
          transition,
          burnSubtitles: Boolean(rawPayload?.burnSubtitles),
          audioId: typeof rawPayload?.audioId === 'string' ? rawPayload.audioId : undefined,
          uploadedVoicePath: uploadedVoice?.path,
          bgmPreset,
          uploadedBgmPath: uploadedBgm?.path,
          bgmVolume: Number(rawPayload?.bgmVolume ?? 0.16),
        });

        return res.json(rendered);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'FFmpeg video rendering failed.';
        return res.status(500).json({ error: message });
      } finally {
        if (uploadedVoice?.path && fs.existsSync(uploadedVoice.path)) fs.unlinkSync(uploadedVoice.path);
        if (uploadedBgm?.path && fs.existsSync(uploadedBgm.path)) fs.unlinkSync(uploadedBgm.path);
      }
    }
  );

  // --- Official Google OAuth 2.0 + Multi-Channel YouTube Integration ---
  app.get('/api/youtube/auth/url', optionalFirebaseAuth, (req: AuthedRequest, res: Response) => {
    try {
      const origin = getRequestOrigin(req);
      const openerOrigin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
      const { url, redirectUri } = buildYouTubeAuthUrl({
        fallbackOrigin: origin,
        openerOrigin,
        firebaseUid: req.authUser?.uid,
        loginHint: req.authUser?.email,
      });
      return res.json({ url, redirectUri });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'YouTube OAuth is not configured.';
      return res.status(503).json({
        error: message,
        redirectUri: getYouTubeCallbackUrl(getRequestOrigin(req)),
        diagnostics: getYouTubeOAuthDiagnostics(getRequestOrigin(req)),
      });
    }
  });

  app.get(['/auth/youtube/callback', '/auth/youtube/callback/'], async (req: Request, res: Response) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const errorParam = typeof req.query.error === 'string' ? req.query.error : '';
    const errorDescParam =
      typeof req.query.error_description === 'string' ? req.query.error_description : '';
    const callbackUrl = getYouTubeCallbackUrl(getRequestOrigin(req));
    const fallbackTargetOrigin = new URL(getAppBaseUrl(getRequestOrigin(req))).origin;

    const renderErrorHtml = (classified: ClassifiedOAuthError, targetOrigin: string) => {
      const stepsHtml = classified.remediationSteps
        .map((step) => `<li style="margin-bottom:6px;line-height:1.45">${escapeHtml(step)}</li>`)
        .join('');
      return `<!doctype html>
<html><body style="background:#0A0B0E;color:#F4F5F7;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:20px;box-sizing:border-box">
<div style="max-width:520px;width:100%;background:#111318;border:1px solid rgba(255,255,255,0.1);border-radius:12px;padding:24px">
  <h3 style="margin:0 0 8px 0;font-size:16px;color:#FDA4AF">${escapeHtml(classified.title)}</h3>
  <p style="margin:0 0 14px 0;font-size:13px;color:#D4D4D8;line-height:1.5">${escapeHtml(classified.message)}</p>
  <ol style="margin:0 0 16px 18px;padding:0;font-size:12px;color:#A1A1AA">${stepsHtml}</ol>
  <button onclick="window.close()" style="background:#E11D48;color:#fff;border:none;border-radius:8px;padding:8px 16px;font-size:12px;font-weight:600;cursor:pointer">Close Window</button>
  <script>
    if (window.opener) {
      window.opener.postMessage({
        type: 'YOUTUBE_OAUTH_ERROR',
        error: ${safeJsonForScript(classified.message)},
        detail: ${safeJsonForScript(classified)}
      }, ${safeJsonForScript(targetOrigin)});
    }
  </script>
</div></body></html>`;
    };

    if (errorParam || !code) {
      const stateOrigin = consumeOAuthStateOrigin(state);
      const classified = classifyOAuthError(
        errorParam || 'authorization_cancelled',
        errorDescParam,
        callbackUrl
      );
      return res.status(400).send(renderErrorHtml(classified, stateOrigin || fallbackTargetOrigin));
    }

    try {
      const { sessionToken, channels, selectedChannelId, targetOrigin } = await exchangeYouTubeAuthCode(
        code,
        state
      );
      return res.send(`<!doctype html>
<html><body style="background:#0A0B0E;color:#F4F5F7;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0">
<div style="text-align:center;max-width:420px;padding:24px">
  <h3>YouTube Account Connected</h3>
  <p style="color:#9CA3AF">Discovered ${channels.length} channel(s). Restoring NEXORA Studio...</p>
  <script>
    if (window.opener) {
      window.opener.postMessage({
        type: 'YOUTUBE_OAUTH_SUCCESS',
        sessionToken: ${safeJsonForScript(sessionToken)},
        channelCount: ${channels.length},
        selectedChannelId: ${safeJsonForScript(selectedChannelId)}
      }, ${safeJsonForScript(targetOrigin)});
      window.close();
    } else {
      window.location.href = '/';
    }
  </script>
</div></body></html>`);
    } catch (err) {
      const oauthDetail = (err as { oauthDetail?: ClassifiedOAuthError })?.oauthDetail;
      const classified =
        oauthDetail ||
        classifyOAuthError(
          'token_exchange_failed',
          err instanceof Error ? err.message : 'OAuth token exchange failed',
          callbackUrl
        );
      return res.status(500).send(renderErrorHtml(classified, fallbackTargetOrigin));
    }
  });

  app.post('/api/youtube/select-channel', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    try {
      const channelId = String(req.body?.channelId || '').trim();
      if (!channelId) return res.status(400).json({ error: 'channelId is required.' });
      const updated = selectUserYouTubeChannel(req.authUser!.uid, channelId);
      const selected = updated.channels.find((c) => c.id === updated.selectedChannelId) || null;
      return res.json({ selectedChannelId: updated.selectedChannelId, channel: selected, channels: updated.channels });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to select channel.' });
    }
  });

  app.post('/api/youtube/disconnect', optionalFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    await disconnectUserYouTube({
      firebaseUid: req.authUser?.uid,
      legacySessionToken: getLegacyYouTubeSession(req),
    });
    return res.json({ disconnected: true });
  });

  app.get('/api/youtube/channel', optionalFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const resolved = await resolveYouTubeAccessToken({
        firebaseUid: req.authUser?.uid,
        legacySessionToken: getLegacyYouTubeSession(req),
      });
      const { channel, channels } = await fetchMyYouTubeChannel(
        resolved.accessToken,
        resolved.selectedChannelId,
        req.authUser?.uid
      );
      return res.json({ connected: true, channel, channels });
    } catch (err: unknown) {
      if (err instanceof Error && (err.message === 'NOT_CONNECTED' || err.message === 'SESSION_EXPIRED')) {
        return res.json({
          connected: false,
          needsReconnect: err.message === 'SESSION_EXPIRED',
          channel: null,
          channels: [],
        });
      }
      const apiErr = err as { status?: number; code?: string; message?: string };
      return res.status(apiErr.status || 500).json({
        connected: false,
        code: apiErr.code || 'YOUTUBE_ERROR',
        error: apiErr.message || 'Failed to fetch YouTube channel.',
      });
    }
  });

  app.get('/api/youtube/videos', optionalFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const resolved = await resolveYouTubeAccessToken({
        firebaseUid: req.authUser?.uid,
        legacySessionToken: getLegacyYouTubeSession(req),
      });
      const maxResults = Math.min(50, Math.max(1, Number(req.query.maxResults) || 25));
      const data = await fetchMyYouTubeVideos(
        resolved.accessToken,
        maxResults,
        resolved.selectedChannelId
      );
      return res.json(data);
    } catch (err: unknown) {
      if (err instanceof Error && (err.message === 'NOT_CONNECTED' || err.message === 'SESSION_EXPIRED')) {
        return res.status(401).json({ error: 'Connect your YouTube account to view channel videos.' });
      }
      const apiErr = err as { status?: number; code?: string; message?: string };
      return res.status(apiErr.status || 500).json({
        code: apiErr.code || 'YOUTUBE_ERROR',
        error: apiErr.message || 'Failed to load YouTube videos.',
      });
    }
  });

  app.patch('/api/youtube/videos/:videoId', optionalFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const resolved = await resolveYouTubeAccessToken({
        firebaseUid: req.authUser?.uid,
        legacySessionToken: getLegacyYouTubeSession(req),
      });
      const videoId = String(req.params.videoId || '').trim();
      if (!/^[a-zA-Z0-9_\-]{6,20}$/.test(videoId)) {
        return res.status(400).json({ error: 'Invalid YouTube video ID.' });
      }
      if (req.body?.userConfirmed !== true) {
        return res.status(400).json({ error: 'Explicit user confirmation is required before updating YouTube videos.' });
      }
      const updated = await updateYouTubeVideoMetadata(resolved.accessToken, videoId, {
        title: String(req.body?.title || ''),
        description: String(req.body?.description || ''),
        tags: Array.isArray(req.body?.tags) ? req.body.tags.map(String) : [],
        categoryId: String(req.body?.categoryId || '28'),
        privacyStatus: String(req.body?.privacyStatus || 'public'),
      });
      return res.json({ updated });
    } catch (err: unknown) {
      if (err instanceof Error && (err.message === 'NOT_CONNECTED' || err.message === 'SESSION_EXPIRED')) {
        return res.status(401).json({ error: 'YouTube account is not connected.' });
      }
      const apiErr = err as { status?: number; code?: string; message?: string };
      return res.status(apiErr.status || 500).json({
        code: apiErr.code || 'YOUTUBE_ERROR',
        error: apiErr.message || 'Failed to update video metadata.',
      });
    }
  });

  app.get('/api/youtube/analytics', optionalFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const resolved = await resolveYouTubeAccessToken({
        firebaseUid: req.authUser?.uid,
        legacySessionToken: getLegacyYouTubeSession(req),
      });
      const rangeDays = Number(req.query.days) || 28;
      const report = await fetchYouTubeAnalyticsReport(
        resolved.accessToken,
        rangeDays,
        resolved.selectedChannelId
      );
      return res.json(report);
    } catch (err: unknown) {
      if (err instanceof Error && (err.message === 'NOT_CONNECTED' || err.message === 'SESSION_EXPIRED')) {
        return res.status(401).json({ error: 'Connect your YouTube account to load real analytics.' });
      }
      const apiErr = err as { status?: number; code?: string; message?: string };
      return res.status(apiErr.status || 500).json({
        error: apiErr.message || 'Failed to load YouTube Analytics.',
      });
    }
  });

  app.post(
    '/api/youtube/upload',
    optionalFirebaseAuth,
    upload.single('videoFile'),
    async (req: AuthedRequest, res: Response) => {
      const uploadedFile = req.file;
      try {
        const approvedByUser = req.body?.approvedByUser === 'true' || req.body?.approvedByUser === true;
        if (!approvedByUser) {
          return res.status(400).json({
            error: 'Explicit user approval is required before publishing a video to YouTube.',
          });
        }

        const resolved = await resolveYouTubeAccessToken({
          firebaseUid: req.authUser?.uid,
          legacySessionToken: getLegacyYouTubeSession(req),
        });

        const title = String(req.body?.title || '').trim();
        const description = String(req.body?.description || '').trim();
        const categoryId = String(req.body?.categoryId || '28').trim();
        const privacyStatus = ['private', 'unlisted', 'public'].includes(req.body?.privacyStatus)
          ? (req.body.privacyStatus as 'private' | 'unlisted' | 'public')
          : 'public';
        const publishAt = req.body?.publishAt ? String(req.body.publishAt).trim() : undefined;
        const tagsRaw = req.body?.tags;
        const tags = Array.isArray(tagsRaw)
          ? tagsRaw.map(String)
          : typeof tagsRaw === 'string' && tagsRaw.trim()
          ? tagsRaw
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean)
          : [];
        const thumbnailBase64 = typeof req.body?.thumbnailBase64 === 'string' ? req.body.thumbnailBase64 : undefined;

        if (!title) {
          return res.status(400).json({ error: 'Video title is required.' });
        }

        const renderedVideoId =
          typeof req.body?.renderedVideoId === 'string' ? req.body.renderedVideoId.trim() : '';
        let targetFilePath = uploadedFile?.path;
        if (!targetFilePath && renderedVideoId) {
          const safePath = resolveSafeMediaPath(`${renderedVideoId}.mp4`);
          if (fs.existsSync(safePath)) {
            targetFilePath = safePath;
          }
        }

        if (!targetFilePath || !fs.existsSync(targetFilePath)) {
          return res.status(400).json({
            error: 'Provide an MP4 file or select a rendered video from AI Video Creator.',
          });
        }

        // Prevent duplicate uploads for authenticated users
        const uploadHash = computeContentHash(title, description || renderedVideoId || title);
        const videoKey = renderedVideoId ? `vid:${renderedVideoId}` : '';
        if (req.authUser?.uid) {
          const uState = getOrCreateUserState(req.authUser.uid, req.authUser.email);
          const dup =
            uState.uploadedHashes[uploadHash] || (videoKey ? uState.uploadedHashes[videoKey] : undefined);
          if (dup) {
            return res.status(409).json({
              code: 'DUPLICATE_UPLOAD',
              error: `Duplicate upload prevented: this video was already published as YouTube video ${dup.videoId} (https://www.youtube.com/watch?v=${dup.videoId}).`,
            });
          }
        }

        const result = await uploadVideoToYouTube({
          accessToken: resolved.accessToken,
          filePath: targetFilePath,
          title,
          description,
          tags,
          categoryId,
          privacyStatus,
          publishAt,
          thumbnailBase64,
        });

        if (req.authUser?.uid && result.videoId) {
          const rec = {
            videoId: result.videoId,
            title,
            uploadedAt: new Date().toISOString(),
          };
          updateUserState(req.authUser.uid, (u) => {
            u.uploadedHashes[uploadHash] = rec;
            if (videoKey) u.uploadedHashes[videoKey] = rec;
          });
        }

        return res.json(result);
      } catch (err: unknown) {
        if (err instanceof Error && (err.message === 'NOT_CONNECTED' || err.message === 'SESSION_EXPIRED')) {
          return res.status(401).json({
            code: 'NOT_CONNECTED',
            error: 'Connect your YouTube account via OAuth 2.0 before uploading.',
          });
        }
        const apiErr = err as { status?: number; code?: string; message?: string };
        return res.status(apiErr.status || 500).json({
          code: apiErr.code || 'UPLOAD_FAILED',
          error: apiErr.message || 'YouTube upload failed.',
        });
      } finally {
        if (uploadedFile?.path && fs.existsSync(uploadedFile.path)) {
          fs.unlinkSync(uploadedFile.path);
        }
      }
    }
  );

  // Return JSON 404 for unknown API endpoints instead of SPA HTML fallback
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Global Express error handler (never leaks stack traces to clients)
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    const status =
      typeof (err as { status?: unknown })?.status === 'number'
        ? (err as { status: number }).status
        : 500;
    recordServerError('express:unhandled', err, {
      statusCode: status,
      path: req.path,
      method: req.method,
    });
    if (res.headersSent) return;
    res.status(status >= 400 && status < 600 ? status : 500).json({
      error: status < 500 && err instanceof Error ? err.message : 'Internal server error.',
    });
  });

  // --- Vite Dev Middleware or Production Static Serving ---
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir, { maxAge: '1h', index: false }));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    } else {
      app.get('/', (_req: Request, res: Response) => {
        res.json({
          ok: true,
          service: 'nexora-youtube-studio-api',
          message: 'Backend API is running. Deploy frontend or run npm run build to serve static UI.',
        });
      });
    }
  }

  const PORT = Number(process.env.PORT) || 3000;
  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    const storageDiag = getStorageDiagnostics();
    console.log(
      `NEXORA Autonomous YouTube Studio server running on http://0.0.0.0:${PORT} (env=${process.env.NODE_ENV || 'development'}, dataDir=${storageDiag.dataDir})`
    );
    if (isProd) {
      if (!storageDiag.customVolumeConfigured) {
        console.warn(
          '[NEXORA WARNING] NEXORA_DATA_DIR is not set. Mount a persistent volume (e.g. /data/nexora) so jobs, OAuth tokens, and rendered videos survive redeploys.'
        );
      }
      if (storageDiag.tokenEncryptionMode !== 'env-key-aes256gcm') {
        console.warn(
          '[NEXORA WARNING] TOKEN_ENCRYPTION_KEY is not set. Set a persistent 32+ character secret so stored YouTube OAuth tokens remain decryptable across redeploys.'
        );
      }
    }
  });

  const gracefulShutdown = () => {
    stopAutonomousWorker();
    httpServer.close(() => process.exit(0));
  };
  process.once('SIGTERM', gracefulShutdown);
  process.once('SIGINT', gracefulShutdown);
  process.on('unhandledRejection', (reason) => {
    recordServerError('process:unhandledRejection', reason);
  });
  process.on('uncaughtException', (err) => {
    recordServerError('process:uncaughtException', err);
  });
}

startServer().catch((err) => {
  recordServerError('server:startup', err);
  process.exit(1);
});
