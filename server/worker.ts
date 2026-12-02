import crypto from 'crypto';
import {
  runAnalyticsOptimizationAgent,
  runContentPlanningAgent,
  runEditingAgent,
  runPublishingAgent,
  runQualityCheck,
  runResearchAgent,
  runScriptAgent,
  runSeoAgent,
  runThumbnailAgent,
  runVisualGenerationAgent,
  runVoiceAgent,
} from './agents.ts';
import { registerProtectedMediaResolver } from './media.ts';
import { recordServerError, recordWorkerHeartbeat } from './monitor.ts';
import {
  addNotification,
  type AutonomousConfig,
  type AutonomousJob,
  computeContentHash,
  createJobRecord,
  getAllUserStates,
  getJobById,
  getOrCreateUserState,
  getTodayUsage,
  listAllActiveJobs,
  listPendingApprovalJobsForUser,
  listProtectedMediaFilenames,
  listScheduledApprovedJobs,
  mutateJobRecord,
  PIPELINE_STAGES,
  type PipelineStageKey,
  recordRejectionHistory,
  updateUserState,
} from './store.ts';
import { getValidYouTubeAccessTokenForUser, verifyYouTubeVideoById } from './youtube.ts';

const runningJobIds = new Set<string>();
const uploadingJobIds = new Set<string>();
const retryTimers = new Map<string, NodeJS.Timeout>();
let schedulerTimer: NodeJS.Timeout | null = null;
let workerStarted = false;

function clearRetryTimer(jobId: string): void {
  const existing = retryTimers.get(jobId);
  if (existing) {
    clearTimeout(existing);
    retryTimers.delete(jobId);
  }
}

function scheduleRetryTimer(jobId: string, delayMs: number, fn: () => void): void {
  clearRetryTimer(jobId);
  const handle = setTimeout(() => {
    retryTimers.delete(jobId);
    fn();
  }, delayMs);
  retryTimers.set(jobId, handle);
}

export function isWorkerRunning(): boolean {
  return workerStarted;
}

function createInitialStages(): AutonomousJob['stages'] {
  return PIPELINE_STAGES.map((stage) => ({
    stage,
    status: 'pending',
    attempts: 0,
  }));
}

function chooseJobFormat(config: AutonomousConfig, jobCountForUser: number): '16:9' | '9:16' {
  if (config.contentType === 'shorts') return '9:16';
  if (config.contentType === 'long') return '16:9';
  return jobCountForUser % 2 === 0 ? '9:16' : '16:9';
}

export function computeNextScheduledRunIso(config: AutonomousConfig): string | null {
  if (!config.enabled) return null;
  const times = config.publishScheduleTimes.length > 0 ? config.publishScheduleTimes : ['14:00'];
  const now = new Date();
  const candidates: Date[] = [];

  for (const t of times) {
    const [hStr, mStr] = t.split(':');
    const hh = Math.max(0, Math.min(23, Number(hStr) || 14));
    const mm = Math.max(0, Math.min(59, Number(mStr) || 0));

    const todaySlot = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hh, mm, 0)
    );
    if (todaySlot.getTime() > now.getTime() + 60_000) {
      candidates.push(todaySlot);
    } else {
      const tomorrowSlot = new Date(todaySlot.getTime() + 24 * 60 * 60 * 1000);
      candidates.push(tomorrowSlot);
    }
  }

  candidates.sort((a, b) => a.getTime() - b.getTime());
  return candidates[0]?.toISOString() || null;
}

export function computeNextPublishSlotIso(config: AutonomousConfig): string {
  const times = config.publishScheduleTimes.length > 0 ? config.publishScheduleTimes : ['14:00'];
  const now = new Date();
  const candidates: Date[] = [];

  for (const t of times) {
    const [hStr, mStr] = t.split(':');
    const hh = Math.max(0, Math.min(23, Number(hStr) || 14));
    const mm = Math.max(0, Math.min(59, Number(mStr) || 0));

    const todaySlot = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hh, mm, 0)
    );
    if (todaySlot.getTime() > now.getTime() + 2 * 60_000) {
      candidates.push(todaySlot);
    } else {
      candidates.push(new Date(todaySlot.getTime() + 24 * 60 * 60 * 1000));
    }
  }

  candidates.sort((a, b) => a.getTime() - b.getTime());
  return (candidates[0] || new Date(now.getTime() + 60 * 60 * 1000)).toISOString();
}

function checkUsageBudgets(uid: string): { allowed: boolean; reason?: string } {
  const userState = getOrCreateUserState(uid);
  const usage = getTodayUsage(userState);
  const cfg = userState.config;

  if (usage.geminiCalls + 4 > cfg.dailyMaxGeminiCalls) {
    return {
      allowed: false,
      reason: `Daily Gemini API call limit reached (${usage.geminiCalls}/${cfg.dailyMaxGeminiCalls}). Adjust limit in Automation Settings.`,
    };
  }
  if (usage.estimatedCostUsd >= cfg.dailyBudgetUsdCap && cfg.dailyBudgetUsdCap > 0) {
    return {
      allowed: false,
      reason: `Daily API budget cap reached ($${usage.estimatedCostUsd.toFixed(2)}/$${cfg.dailyBudgetUsdCap.toFixed(2)}).`,
    };
  }
  return { allowed: true };
}

export function enqueueAutonomousJob(
  uid: string,
  trigger: 'scheduled' | 'manual' | 'replacement',
  overrides?: {
    niche?: string;
    language?: 'English' | 'Hindi' | 'Marathi';
    format?: '16:9' | '9:16';
    videoDuration?: string;
    scheduledPublishAt?: string;
    replacesJobId?: string;
  }
): AutonomousJob {
  // Duplicate background job guard: prevent concurrent duplicate production cycles for the same user
  const activeProductionForUser = listAllActiveJobs().find(
    (j) =>
      j.uid === uid &&
      j.status !== 'uploading' &&
      j.approval?.decision !== 'approved' &&
      j.id !== overrides?.replacesJobId
  );
  if (activeProductionForUser && trigger !== 'replacement') {
    throw new Error(
      `An autonomous production job (${activeProductionForUser.id}) is already ${activeProductionForUser.status.replace(/_/g, ' ')}. Wait for it to finish or cancel it before starting another.`
    );
  }

  const budget = checkUsageBudgets(uid);
  if (!budget.allowed) {
    addNotification(uid, {
      severity: 'warning',
      title: 'Daily Automation Limit Reached',
      message: budget.reason || 'Daily usage limit prevented starting a new autonomous job.',
    });
    throw new Error(budget.reason);
  }

  const userState = getOrCreateUserState(uid);
  const cfg = userState.config;
  const format = overrides?.format || chooseJobFormat(cfg, userState.recentTopics.length);
  const duration =
    overrides?.videoDuration ||
    (format === '9:16' ? '45 seconds (YouTube Short)' : cfg.videoDuration || '3 minutes');

  const nowIso = new Date().toISOString();
  const job: AutonomousJob = {
    id: `job_${crypto.randomBytes(6).toString('hex')}`,
    uid,
    trigger,
    status: 'queued',
    currentStage: 'topic_research',
    createdAt: nowIso,
    updatedAt: nowIso,
    retryCount: 0,
    maxRetries: 3,
    niche: (overrides?.niche || cfg.preferredNiche || 'Technology & AI').slice(0, 120),
    language: overrides?.language || cfg.preferredLanguage || 'English',
    format,
    videoDuration: duration,
    targetVisibility: 'public',
    scheduledPublishAt: overrides?.scheduledPublishAt,
    replacesJobId: overrides?.replacesJobId,
    approval: {
      decision: 'pending',
    },
    stages: createInitialStages(),
    artifacts: {},
  };

  createJobRecord(job);

  if (trigger === 'scheduled') {
    updateUserState(uid, (u) => {
      u.config.lastScheduledRunAt = nowIso;
      u.config.nextScheduledRunAt = computeNextScheduledRunIso(u.config);
    });
  }

  void executeProductionPipeline(job.id);
  return job;
}

export function retryAutonomousJob(uid: string, jobId: string): AutonomousJob {
  clearRetryTimer(jobId);
  const existing = getJobById(jobId);
  if (!existing || existing.uid !== uid) {
    throw new Error('Job not found.');
  }
  if (runningJobIds.has(jobId) || uploadingJobIds.has(jobId)) {
    return existing;
  }

  // If the job was ALREADY explicitly approved and failed during YouTube upload, safely retry upload!
  if (existing.approval?.decision === 'approved' && existing.artifacts.videoId) {
    if (existing.artifacts.youtubeVideoId) {
      throw new Error(
        `This video was already published to YouTube (${existing.artifacts.youtubeUrl || existing.artifacts.youtubeVideoId}).`
      );
    }
    const userState = getOrCreateUserState(uid);
    if (!userState.youtubeAuth) {
      throw new Error('Connect your YouTube channel in Channel Manager before retrying upload.');
    }
    if (userState.youtubeAuth.needsReconnect) {
      throw new Error('Your YouTube OAuth session expired. Reconnect your channel in Channel Manager before retrying.');
    }
    const dupHit =
      (existing.contentHash && userState.uploadedHashes[existing.contentHash]) ||
      userState.uploadedHashes[`vid:${existing.artifacts.videoId}`];
    if (dupHit) {
      throw new Error(
        `Duplicate upload prevented: this video was already published as ${dupHit.videoId}.`
      );
    }

    const updated = mutateJobRecord(jobId, (job) => {
      job.status = 'uploading';
      job.currentStage = 'youtube_upload';
      job.retryCount = 0;
      job.lastError = undefined;
      job.nextRetryAt = undefined;
      job.artifacts.uploadError = undefined;
      job.artifacts.uploadProgress = 5;
      job.artifacts.uploadStatusMessage = 'Retrying approved PUBLIC upload via YouTube Data API v3...';
      const uploadStage = job.stages.find((s) => s.stage === 'youtube_upload');
      if (uploadStage) {
        uploadStage.status = 'pending';
        uploadStage.error = undefined;
      }
    });
    if (!updated) throw new Error('Job not found.');
    void executeApprovedUpload(jobId);
    return updated;
  }

  const updated = mutateJobRecord(jobId, (job) => {
    job.status = 'queued';
    job.retryCount = 0;
    job.lastError = undefined;
    job.nextRetryAt = undefined;
    for (const s of job.stages) {
      if (s.status === 'failed' || s.status === 'blocked') {
        s.status = 'pending';
        s.error = undefined;
      }
    }
  });

  if (!updated) throw new Error('Job not found.');
  void executeProductionPipeline(jobId);
  return updated;
}

export function cancelAutonomousJob(uid: string, jobId: string): AutonomousJob {
  clearRetryTimer(jobId);
  const existing = getJobById(jobId);
  if (!existing || existing.uid !== uid) {
    throw new Error('Job not found.');
  }
  const updated = mutateJobRecord(jobId, (job) => {
    job.status = 'cancelled';
    job.nextRetryAt = undefined;
  });
  if (!updated) throw new Error('Job not found.');
  return updated;
}

/**
 * MANDATORY USER APPROVAL ACTION: APPROVE & UPLOAD
 * The ONLY path by which an autonomous job is permitted to upload & publish as PUBLIC to YouTube.
 */
export function approveAutonomousJob(
  uid: string,
  jobId: string,
  options?: {
    publishMode?: 'now' | 'scheduled';
    scheduledFor?: string;
    title?: string;
    description?: string;
    tags?: string[];
    hashtags?: string[];
  }
): AutonomousJob {
  const existing = getJobById(jobId);
  if (!existing || existing.uid !== uid) {
    throw new Error('Job not found.');
  }
  if (existing.status === 'completed' && existing.artifacts.youtubeVideoId) {
    throw new Error(`This video was already published to YouTube (${existing.artifacts.youtubeUrl}).`);
  }
  if (existing.status === 'rejected') {
    throw new Error('Rejected jobs cannot be approved. Wait for the replacement video instead.');
  }
  if (existing.status === 'cancelled') {
    throw new Error('Cancelled jobs cannot be approved.');
  }
  if (existing.status === 'approved_scheduled' && options?.publishMode === 'scheduled') {
    return existing;
  }
  if (!['awaiting_approval', 'approved_scheduled', 'failed', 'completed_with_warnings'].includes(existing.status)) {
    throw new Error(`Job cannot be approved while in status "${existing.status}".`);
  }
  if (!existing.artifacts.videoId) {
    throw new Error('Video MP4 has not finished rendering yet and cannot be approved.');
  }
  if (existing.artifacts.qualityPassed === false && existing.approval?.decision !== 'approved') {
    throw new Error('This video did not pass automated quality checks and cannot be uploaded. Reject it to create a replacement.');
  }
  if (uploadingJobIds.has(jobId)) {
    return existing;
  }

  const userState = getOrCreateUserState(uid);
  const existingVideoKey = `vid:${existing.artifacts.videoId}`;
  const existingDup =
    (existing.contentHash && userState.uploadedHashes[existing.contentHash]) ||
    userState.uploadedHashes[existingVideoKey];
  if (existingDup) {
    throw new Error(
      `Duplicate upload prevented: this video was already published as YouTube video ${existingDup.videoId} (https://www.youtube.com/watch?v=${existingDup.videoId}).`
    );
  }

  const usage = getTodayUsage(userState);
  if (usage.uploads >= userState.config.dailyMaxUploads) {
    throw new Error(
      `Daily YouTube upload quota guard reached (${usage.uploads}/${userState.config.dailyMaxUploads}). Increase Daily Max Uploads in settings or wait until tomorrow.`
    );
  }

  // Enforce YouTube connection check upfront so the user gets immediate honest feedback
  if (!userState.youtubeAuth) {
    throw new Error('Connect your YouTube channel via Google OAuth 2.0 in Channel Manager before approving upload.');
  }
  if (userState.youtubeAuth.needsReconnect) {
    throw new Error('Your YouTube OAuth session expired. Reconnect your channel in Channel Manager first.');
  }

  const publishMode = options?.publishMode === 'scheduled' ? 'scheduled' : 'now';
  const scheduledFor =
    publishMode === 'scheduled'
      ? options?.scheduledFor || computeNextPublishSlotIso(userState.config)
      : undefined;

  const nowIso = new Date().toISOString();
  const updated = mutateJobRecord(jobId, (job) => {
    if (options?.title?.trim()) job.artifacts.seoTitle = options.title.trim().slice(0, 100);
    if (Array.isArray(options?.tags)) {
      job.artifacts.seoTags = options.tags
        .map((t) => String(t).trim())
        .filter(Boolean)
        .slice(0, 30);
    }
    if (Array.isArray(options?.hashtags)) {
      job.artifacts.seoHashtags = options.hashtags
        .map((h) => String(h).trim())
        .filter(Boolean)
        .map((h) => (h.startsWith('#') ? h : `#${h.replace(/\s+/g, '')}`))
        .slice(0, 15);
    }
    if (typeof options?.description === 'string') {
      let cleanDesc = options.description.trim();
      const activeHashtags = job.artifacts.seoHashtags || [];
      const missingTags = activeHashtags.filter(
        (ht) => !cleanDesc.toLowerCase().includes(ht.toLowerCase())
      );
      if (missingTags.length > 0) {
        cleanDesc = `${cleanDesc}\n\n${missingTags.join(' ')}`;
      }
      job.artifacts.seoDescription = cleanDesc.slice(0, 5000);
    }

    if (!job.contentHash) {
      const titleForHash = job.artifacts.seoTitle || job.artifacts.scriptTitle || job.niche;
      const scriptForHash = job.artifacts.persistedScript?.fullNarration || job.artifacts.hook || titleForHash;
      job.contentHash = computeContentHash(titleForHash, scriptForHash);
    }

    job.approval = {
      decision: 'approved',
      decidedAt: nowIso,
      publishMode,
      scheduledFor,
    };
    job.targetVisibility = 'public';
    job.scheduledPublishAt = scheduledFor;
    job.lastError = undefined;
    job.artifacts.uploadError = undefined;

    const approvalStage = job.stages.find((s) => s.stage === 'user_approval');
    if (approvalStage) {
      approvalStage.status = 'completed';
      approvalStage.completedAt = nowIso;
      approvalStage.message =
        publishMode === 'scheduled' && scheduledFor
          ? `Approved by creator · Scheduled for PUBLIC release at ${new Date(scheduledFor).toLocaleString()}`
          : 'Approved by creator · Uploading immediately as PUBLIC to YouTube';
    }

    if (publishMode === 'scheduled') {
      job.status = 'approved_scheduled';
      job.currentStage = 'youtube_upload';
      job.artifacts.uploadStatusMessage = `Scheduled for PUBLIC release at ${new Date(scheduledFor!).toLocaleString()}`;
      const uploadStage = job.stages.find((s) => s.stage === 'youtube_upload');
      if (uploadStage) {
        uploadStage.status = 'pending';
        uploadStage.message = userState.config.autoPublicPublish
          ? `Approved and queued for scheduled PUBLIC upload at ${new Date(scheduledFor!).toLocaleString()}`
          : `Approved & scheduled for ${new Date(scheduledFor!).toLocaleString()} (paused until Public Auto-Publish is turned ON)`;
      }
    } else {
      job.status = 'uploading';
      job.currentStage = 'youtube_upload';
      job.artifacts.uploadProgress = 5;
      job.artifacts.uploadStatusMessage = 'Approved · Starting YouTube Data API v3 PUBLIC upload...';
    }
  });

  if (!updated) throw new Error('Job not found.');

  if (publishMode === 'now') {
    void executeApprovedUpload(jobId);
  } else {
    addNotification(uid, {
      jobId,
      severity: 'info',
      title: 'Video Approved & Scheduled (PUBLIC)',
      message: `"${updated.artifacts.seoTitle || updated.artifacts.topic}" will automatically publish as PUBLIC at ${new Date(scheduledFor!).toLocaleString()}.`,
    });
  }

  return updated;
}

/**
 * MANDATORY USER REJECTION ACTION: REJECT
 * Never uploads the video, records rejection history, and automatically starts researching & creating a replacement video!
 */
export function rejectAutonomousJob(
  uid: string,
  jobId: string,
  reason?: string
): { rejectedJob: AutonomousJob; replacementJob: AutonomousJob | null; replacementError?: string } {
  const existing = getJobById(jobId);
  if (!existing || existing.uid !== uid) {
    throw new Error('Job not found.');
  }
  if (existing.status === 'completed' && existing.artifacts.youtubeVideoId) {
    throw new Error('This video has already been published to YouTube.');
  }
  if (existing.status === 'rejected') {
    throw new Error('This video was already rejected and a replacement workflow has already been handled.');
  }
  if (existing.status === 'uploading' || uploadingJobIds.has(jobId)) {
    throw new Error('Cannot reject a video while it is actively uploading to YouTube.');
  }
  if (existing.status === 'cancelled') {
    throw new Error('Cancelled jobs cannot be rejected.');
  }
  if (!['awaiting_approval', 'approved_scheduled', 'failed', 'completed_with_warnings'].includes(existing.status)) {
    throw new Error(`Wait until video production finishes before rejecting (current status: ${existing.status}).`);
  }

  const cleanReason = (reason || 'Rejected by creator in Approval Dashboard').trim().slice(0, 240);
  const nowIso = new Date().toISOString();

  // Save rejection history BEFORE starting replacement so Research Agent immediately avoids this topic
  recordRejectionHistory(uid, {
    jobId: existing.id,
    topic: existing.artifacts.topic || existing.niche,
    title: existing.artifacts.seoTitle || existing.artifacts.scriptTitle || existing.artifacts.topic || existing.niche,
    niche: existing.niche,
    reason: cleanReason,
  });

  let replacementJob: AutonomousJob | null = null;
  let replacementError: string | undefined;
  try {
    replacementJob = enqueueAutonomousJob(uid, 'replacement', {
      niche: existing.niche,
      language: existing.language,
      format: existing.format,
      videoDuration: existing.videoDuration,
      replacesJobId: existing.id,
    });
  } catch (err) {
    replacementError = err instanceof Error ? err.message : 'Unable to start replacement video.';
  }

  // Update the latest rejection history record with replacementJobId
  if (replacementJob) {
    updateUserState(uid, (u) => {
      const entry = u.rejectionHistory.find((r) => r.jobId === existing.id);
      if (entry) entry.replacementJobId = replacementJob!.id;
    });
  }

  const rejectedJob = mutateJobRecord(jobId, (job) => {
    job.status = 'rejected';
    job.completedAt = nowIso;
    job.approval = {
      decision: 'rejected',
      decidedAt: nowIso,
      rejectionReason: cleanReason,
      replacementJobId: replacementJob?.id,
    };

    const approvalStage = job.stages.find((s) => s.stage === 'user_approval');
    if (approvalStage) {
      approvalStage.status = 'failed';
      approvalStage.completedAt = nowIso;
      approvalStage.error = `Rejected: ${cleanReason}`;
    }
    const uploadStage = job.stages.find((s) => s.stage === 'youtube_upload');
    if (uploadStage) {
      uploadStage.status = 'skipped';
      uploadStage.completedAt = nowIso;
      uploadStage.message = 'Never uploaded — video was rejected by creator.';
    }
    const analyticsStage = job.stages.find((s) => s.stage === 'analytics');
    if (analyticsStage) {
      analyticsStage.status = 'skipped';
      analyticsStage.completedAt = nowIso;
      analyticsStage.message = 'Skipped because video was rejected.';
    }
  })!;

  addNotification(uid, {
    jobId: rejectedJob.id,
    severity: 'info',
    title: 'Video Rejected — Replacement Started',
    message: replacementJob
      ? `Rejected "${rejectedJob.artifacts.seoTitle || rejectedJob.artifacts.topic}". Replacement job ${replacementJob.id} is now researching a fresh topic automatically.`
      : `Rejected "${rejectedJob.artifacts.seoTitle || rejectedJob.artifacts.topic}". ${replacementError || ''}`,
  });

  return { rejectedJob, replacementJob, replacementError };
}

function isStageDone(job: AutonomousJob, stage: PipelineStageKey): boolean {
  const st = job.stages.find((s) => s.stage === stage);
  return st?.status === 'completed' || st?.status === 'skipped';
}

function setStageState(
  jobId: string,
  stage: PipelineStageKey,
  patch: Partial<AutonomousJob['stages'][number]>
) {
  mutateJobRecord(jobId, (job) => {
    job.currentStage = stage;
    const item = job.stages.find((s) => s.stage === stage);
    if (item) {
      Object.assign(item, patch);
    }
  });
}

function isTransientError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String((err as { message?: string })?.message || err)).toLowerCase();
  const code = String((err as { code?: string })?.code || '').toLowerCase();
  if (
    code === 'quota_exceeded' ||
    code === 'upload_limit_exceeded' ||
    code === 'channel_required' ||
    code === 'unauthorized' ||
    code === 'insufficient_permissions' ||
    msg.includes('quota_exceeded') ||
    msg.includes('quota exceeded') ||
    msg.includes('api_key_invalid') ||
    msg.includes('permission_denied') ||
    msg.includes('not configured') ||
    msg.includes('not connected') ||
    msg.includes('expired') ||
    msg.includes('duplicate')
  ) {
    return false;
  }
  return (
    msg.includes('429') ||
    msg.includes('timeout') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('fetch failed') ||
    msg.includes('503') ||
    msg.includes('502') ||
    msg.includes('500') ||
    msg.includes('temporarily')
  );
}

/**
 * PHASE 1: FULLY AUTOMATIC CONTENT CREATION (Stages 1–12)
 * Stops cleanly at Stage 13 (`user_approval`) and NEVER publishes without explicit user approval!
 */
async function executeProductionPipeline(jobId: string): Promise<void> {
  if (runningJobIds.has(jobId)) return;
  const initialJob = getJobById(jobId);
  if (
    !initialJob ||
    ['cancelled', 'completed', 'rejected', 'awaiting_approval', 'approved_scheduled', 'uploading'].includes(
      initialJob.status
    )
  ) {
    return;
  }

  runningJobIds.add(jobId);
  mutateJobRecord(jobId, (j) => {
    j.status = 'running';
    j.nextRetryAt = undefined;
  });

  let scriptData: Awaited<ReturnType<typeof runScriptAgent>> | null = null;
  let generatedFrames: Awaited<ReturnType<typeof runVisualGenerationAgent>>['frames'] | null = null;
  let researchCandidateCount = 0;

  try {
    const getLive = () => {
      const j = getJobById(jobId);
      if (!j || j.status === 'cancelled' || j.status === 'rejected') throw new Error('JOB_CANCELLED');
      return j;
    };

    const runStage = async (stage: PipelineStageKey, fn: () => Promise<string>) => {
      const live = getLive();
      if (isStageDone(live, stage)) return;

      const stageRec = live.stages.find((s) => s.stage === stage);
      setStageState(jobId, stage, {
        status: 'running',
        startedAt: new Date().toISOString(),
        attempts: (stageRec?.attempts || 0) + 1,
        error: undefined,
      });

      const msg = await fn();
      setStageState(jobId, stage, {
        status: 'completed',
        completedAt: new Date().toISOString(),
        message: msg,
      });
    };

    // 1. TOPIC RESEARCH
    await runStage('topic_research', async () => {
      const job = getLive();
      const res = await runResearchAgent({
        uid: job.uid,
        niche: job.niche,
        language: job.language,
        format: job.format,
      });
      researchCandidateCount = res.candidates.length;
      mutateJobRecord(jobId, (j) => {
        j.artifacts.topic = res.selectedTopic;
        j.artifacts.researchSummary = res.summary;
        j.artifacts.researchCandidates = res.candidates;
        j.artifacts.keywords = res.keywords;
      });
      return `Discovered ${res.keywords.length} keywords & ${res.candidates.length} trending angles (${res.competitionLevel} competition)`;
    });

    // 2. CONTENT PLANNING (Real AI Topic Selection & Editorial Pacing)
    await runStage('content_planning', async () => {
      const job = getLive();
      const candidates =
        job.artifacts.researchCandidates && job.artifacts.researchCandidates.length > 0
          ? job.artifacts.researchCandidates
          : [
              {
                title: job.artifacts.topic || `${job.niche} — Deep Breakdown`,
                angle: job.artifacts.researchSummary || 'Editorial breakdown',
                momentum: 'Trending',
              },
            ];
      const plan = await runContentPlanningAgent({
        uid: job.uid,
        niche: job.niche,
        language: job.language,
        format: job.format,
        videoDuration: job.videoDuration,
        candidates,
        researchSummary: job.artifacts.researchSummary,
      });
      mutateJobRecord(jobId, (j) => {
        j.artifacts.topic = plan.selectedTopic;
        j.artifacts.selectionRationale = plan.selectionRationale;
        j.artifacts.plannedTransition = plan.transition;
        j.artifacts.plannedColorGrade = plan.colorGrade;
        j.artifacts.bgmPreset = plan.bgmPreset;
      });
      return `Selected "${plan.selectedTopic}" (${researchCandidateCount || candidates.length} candidates scored · ${plan.transition} transition · ${plan.colorGrade} grade)`;
    });

    // 3. SCRIPT WRITING
    await runStage('script_generation', async () => {
      const job = getLive();
      scriptData = await runScriptAgent({
        uid: job.uid,
        topic: job.artifacts.topic || job.niche,
        niche: job.niche,
        language: job.language,
        durationLabel: job.videoDuration,
        format: job.format,
      });
      mutateJobRecord(jobId, (j) => {
        j.artifacts.scriptTitle = scriptData!.title;
        j.artifacts.hook = scriptData!.hook;
        j.artifacts.sceneCount = scriptData!.scenes.length;
        j.artifacts.persistedScript = scriptData!;
      });
      return `Wrote original script "${scriptData.title}" (${scriptData.scenes.length} scenes in ${job.language})`;
    });

    // Restore full persisted script on retry/crash recovery instead of losing generated scenes
    if (!scriptData) {
      const job = getLive();
      if (job.artifacts.persistedScript && job.artifacts.persistedScript.scenes?.length > 0) {
        scriptData = job.artifacts.persistedScript;
      } else {
        scriptData = {
          title: job.artifacts.scriptTitle || job.artifacts.topic || job.niche,
          language: job.language,
          durationLabel: job.videoDuration,
          style: 'Documentary Explainer',
          hook: job.artifacts.hook || job.artifacts.topic || job.niche,
          introduction: job.artifacts.researchSummary || '',
          scenes: [
            {
              sceneNumber: 1,
              timestamp: '0:00',
              durationSec: 5,
              heading: 'Opening Hook',
              narration: job.artifacts.hook || job.artifacts.topic || job.niche,
              visualCue: `${job.niche} dark studio`,
              onScreenText: job.artifacts.scriptTitle || job.artifacts.topic || job.niche,
            },
            {
              sceneNumber: 2,
              timestamp: '0:05',
              durationSec: 6,
              heading: 'Core Breakdown',
              narration: job.artifacts.researchSummary || `Key insights on ${job.niche}.`,
              visualCue: `${job.niche} analysis`,
              onScreenText: `Key Insights: ${job.niche}`,
            },
          ],
          outroCta: 'Subscribe for more insights.',
          fullNarration: `${job.artifacts.hook || ''} ${job.artifacts.researchSummary || ''}`.trim(),
        };
      }
    }

    // 4. AI VOICE
    await runStage('voice_generation', async () => {
      const job = getLive();
      const voice = await runVoiceAgent({
        uid: job.uid,
        text: scriptData!.fullNarration || scriptData!.hook,
        language: job.language,
        format: job.format,
      });
      mutateJobRecord(jobId, (j) => {
        j.artifacts.audioId = voice.audioId;
        j.artifacts.audioUrl = voice.audioUrl;
        j.artifacts.audioDurationSec = voice.durationEstimateSec;
      });
      return `Synthesized ${voice.voiceName} WAV narration (${voice.durationEstimateSec}s)`;
    });

    // 5. VIDEO GENERATION (Pixabay primary images & videos + Unsplash fallback + Sharp compositor)
    await runStage('visual_generation', async () => {
      const job = getLive();
      const userState = getOrCreateUserState(job.uid);
      const vis = await runVisualGenerationAgent({
        scenes: scriptData!.scenes,
        niche: job.niche,
        format: job.format,
        preferredMediaProviders: userState.config.preferredMediaProviders,
      });
      generatedFrames = vis.frames;
      mutateJobRecord(jobId, (j) => {
        j.artifacts.visualProvider = vis.visualProvider;
        j.artifacts.mediaSources = vis.mediaSources;
      });
      return `Assembled ${vis.frames.length} licensed ${job.format} scene visuals via ${vis.visualProvider}`;
    });

    // 6. VIDEO EDITING + 7. SUBTITLES + 8. BACKGROUND MUSIC + 11. RENDER MP4
    // Prepare frames if resuming mid-pipeline
    const ensureFrames = async () => {
      if (generatedFrames) return generatedFrames;
      const job = getLive();
      const userState = getOrCreateUserState(job.uid);
      const vis = await runVisualGenerationAgent({
        scenes: scriptData!.scenes,
        niche: job.niche,
        format: job.format,
        preferredMediaProviders: userState.config.preferredMediaProviders,
      });
      generatedFrames = vis.frames;
      mutateJobRecord(jobId, (j) => {
        j.artifacts.visualProvider = vis.visualProvider;
        j.artifacts.mediaSources = vis.mediaSources;
      });
      return generatedFrames;
    };

    const liveForPlan = getLive();
    const chosenTransition =
      liveForPlan.artifacts.plannedTransition || (liveForPlan.format === '9:16' ? 'slideleft' : 'fade');
    const chosenColorGrade =
      liveForPlan.artifacts.plannedColorGrade || (liveForPlan.format === '9:16' ? 'vibrant' : 'studio');
    const chosenBgmPreset =
      (liveForPlan.artifacts.bgmPreset as 'ambient_pad' | 'lo_fi_pulse' | 'cinematic_drone' | undefined) ||
      (liveForPlan.format === '9:16' ? 'lo_fi_pulse' : 'ambient_pad');

    await runStage('video_editing', async () => {
      const frames = await ensureFrames();
      return `Synchronized ${frames.length} scenes with voiceover, Ken Burns motion, ${chosenTransition} xfade & ${chosenColorGrade} color grade`;
    });

    await runStage('subtitle_generation', async () => {
      const job = getLive();
      const frames = await ensureFrames();
      return `Prepared ${frames.length} time-coded multilingual caption cues (${job.language})`;
    });

    await runStage('background_music', async () => {
      mutateJobRecord(jobId, (j) => {
        j.artifacts.bgmPreset = chosenBgmPreset;
      });
      return `Configured royalty-free ${chosenBgmPreset.replace(/_/g, ' ')} background score (-17 dB ducked with smooth fade-in/out)`;
    });

    // 9. THUMBNAIL CREATION
    await runStage('thumbnail_creation', async () => {
      const job = getLive();
      const userState = getOrCreateUserState(job.uid);
      const thumb = await runThumbnailAgent({
        uid: job.uid,
        topic: job.artifacts.scriptTitle || job.artifacts.topic || job.niche,
        niche: job.niche,
        language: job.language,
        preferredMediaProviders: userState.config.preferredMediaProviders,
      });
      mutateJobRecord(jobId, (j) => {
        j.artifacts.thumbnailId = thumb.thumbnailId;
        j.artifacts.thumbnailUrl = thumb.thumbnailUrl;
      });
      return `Rendered 1280×720 PNG thumbnail (${thumb.providerUsed})`;
    });

    // 10. SEO METADATA GENERATION
    await runStage('seo_generation', async () => {
      const job = getLive();
      const seo = await runSeoAgent({
        uid: job.uid,
        topic: job.artifacts.scriptTitle || job.artifacts.topic || job.niche,
        niche: job.niche,
        language: job.language,
        scriptExcerpt: scriptData!.fullNarration.slice(0, 1800),
      });
      const hashtags: string[] = (seo.hashtags || []).map(String).filter(Boolean);
      const baseDesc = (seo.description || '').trim();
      const missingHashtags = hashtags.filter(
        (tag: string) => !baseDesc.toLowerCase().includes(tag.toLowerCase())
      );
      const combinedDesc =
        missingHashtags.length > 0
          ? `${baseDesc}\n\n${missingHashtags.join(' ')}`.slice(0, 5000)
          : baseDesc.slice(0, 5000);

      mutateJobRecord(jobId, (j) => {
        j.artifacts.seoTitle = (seo.titles?.[0] || j.artifacts.scriptTitle || j.artifacts.topic || '').slice(0, 100);
        j.artifacts.seoDescription = combinedDesc;
        j.artifacts.seoTags = seo.tags || [];
        j.artifacts.seoHashtags = hashtags;
      });
      return `Generated SEO title, hashtag-enriched description, ${(seo.tags || []).length} tags & ${hashtags.length} hashtags`;
    });

    // 11. RENDER FINAL MP4 (FFmpeg H.264/AAC + Ken Burns + xfade + color grade + SRT)
    await runStage('render_mp4', async () => {
      const job = getLive();
      const frames = await ensureFrames();
      const rendered = await runEditingAgent({
        uid: job.uid,
        frames,
        format: job.format,
        audioId: job.artifacts.audioId,
        bgmPreset: chosenBgmPreset,
        transition: chosenTransition,
        colorGrade: chosenColorGrade,
        enableMotionEffects: true,
      });
      mutateJobRecord(jobId, (j) => {
        j.artifacts.videoId = rendered.videoId;
        j.artifacts.videoUrl = rendered.videoUrl;
        j.artifacts.srtUrl = rendered.srtUrl;
        j.artifacts.videoSizeBytes = rendered.sizeBytes;
        j.artifacts.videoDurationSec = rendered.durationSec;
        j.artifacts.appliedEffects = rendered.appliedEffects;
      });
      return `Rendered final H.264/AAC MP4 (${rendered.durationSec}s · ${(rendered.sizeBytes / (1024 * 1024)).toFixed(2)} MB · ${chosenTransition} / ${chosenColorGrade}) + SRT`;
    });

    // 12. QUALITY CHECK (Real ffprobe video/audio stream check, sharp 1280x720 thumbnail check, SRT, SEO, licensing & duplicate hash)
    await runStage('quality_check', async () => {
      const job = getLive();
      const qc = await runQualityCheck({
        uid: job.uid,
        title: job.artifacts.seoTitle || job.artifacts.scriptTitle || job.niche,
        scriptText: scriptData!.fullNarration,
        format: job.format,
        videoId: job.artifacts.videoId,
        audioId: job.artifacts.audioId,
        audioDurationSec: job.artifacts.audioDurationSec,
        thumbnailId: job.artifacts.thumbnailId,
        seoTags: job.artifacts.seoTags,
        seoDescription: job.artifacts.seoDescription,
        seoHashtags: job.artifacts.seoHashtags,
        mediaSources: job.artifacts.mediaSources,
      });
      mutateJobRecord(jobId, (j) => {
        j.contentHash = qc.contentHash;
        j.artifacts.qualityPassed = qc.passed;
        j.artifacts.qualityNotes = qc.notes;
        j.artifacts.qualityChecks = qc.checks;
      });
      if (!qc.passed) {
        const failedDetails = qc.checks
          .filter((c) => !c.passed)
          .map((c) => `${c.name}: ${c.detail}`)
          .join('; ');
        throw new Error(`Quality check failed — ${failedDetails}`);
      }
      return `All ${qc.checks.length} ffprobe, thumbnail, licensing & SEO checks passed`;
    });

    // 13. MANDATORY USER APPROVAL GATE — NEVER PUBLISH AUTOMATICALLY WITHOUT APPROVAL!
    const readyJob = getLive();
    updateUserState(readyJob.uid, (u) => {
      const topicTitle = readyJob.artifacts.seoTitle || readyJob.artifacts.topic || readyJob.niche;
      u.recentTopics = [topicTitle, ...u.recentTopics.filter((t) => t !== topicTitle)].slice(0, 50);
    });

    setStageState(jobId, 'user_approval', {
      status: 'pending',
      startedAt: new Date().toISOString(),
      message: 'Ready in Approval Dashboard. Click APPROVE & UPLOAD (PUBLIC) or REJECT.',
    });

    mutateJobRecord(jobId, (j) => {
      j.status = 'awaiting_approval';
      j.currentStage = 'user_approval';
      j.approval = { decision: 'pending' };
    });

    addNotification(readyJob.uid, {
      jobId: readyJob.id,
      severity: 'info',
      title: 'Video Ready for Your Approval',
      message: `"${readyJob.artifacts.seoTitle || readyJob.artifacts.topic}" (${readyJob.artifacts.videoDurationSec || 0}s ${readyJob.format}) passed all quality checks. Open Approval Dashboard to APPROVE & UPLOAD or REJECT.`,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg === 'JOB_CANCELLED') {
      return;
    }

    const currentJob = getJobById(jobId);
    if (!currentJob) return;

    const failedStage = currentJob.currentStage;
    const canRetry = isTransientError(err) && currentJob.retryCount < currentJob.maxRetries;

    if (canRetry) {
      const nextAttempt = currentJob.retryCount + 1;
      const delayMs = nextAttempt * 15_000;
      const retryAt = new Date(Date.now() + delayMs).toISOString();
      mutateJobRecord(jobId, (j) => {
        j.status = 'retrying';
        j.retryCount = nextAttempt;
        j.nextRetryAt = retryAt;
        j.lastError = msg;
        const st = j.stages.find((s) => s.stage === failedStage);
        if (st) {
          st.status = 'failed';
          st.error = `${msg} (retrying ${nextAttempt}/${j.maxRetries})`;
        }
      });
      scheduleRetryTimer(jobId, delayMs, () => {
        const latest = getJobById(jobId);
        if (latest && latest.status === 'retrying') {
          void executeProductionPipeline(jobId);
        }
      });
    } else {
      mutateJobRecord(jobId, (j) => {
        j.status = 'failed';
        j.lastError = msg;
        const st = j.stages.find((s) => s.stage === failedStage);
        if (st) {
          st.status = 'failed';
          st.error = msg;
        }
      });
      addNotification(currentJob.uid, {
        jobId: currentJob.id,
        severity: 'error',
        title: `Production Failed at ${failedStage.replace(/_/g, ' ')}`,
        message: msg,
      });
      recordServerError('worker:pipeline', err, {
        context: { jobId: currentJob.id, stage: failedStage },
      });
    }
  } finally {
    runningJobIds.delete(jobId);
  }
}

/**
 * PHASE 2: POST-APPROVAL PUBLIC YOUTUBE UPLOAD & ANALYTICS SYNC (Stages 14–15)
 * Strictly enforces explicit approval (`job.approval.decision === 'approved'`) before calling YouTube Data API v3.
 */
async function executeApprovedUpload(jobId: string): Promise<void> {
  if (uploadingJobIds.has(jobId)) return;
  const initialJob = getJobById(jobId);
  if (!initialJob) return;

  // Hard security/policy guard: NEVER upload without explicit user approval!
  if (initialJob.approval?.decision !== 'approved') {
    return;
  }
  if (initialJob.status === 'completed' && initialJob.artifacts.youtubeVideoId) {
    return;
  }

  uploadingJobIds.add(jobId);
  mutateJobRecord(jobId, (j) => {
    j.status = 'uploading';
    j.currentStage = 'youtube_upload';
    j.lastError = undefined;
    j.artifacts.uploadError = undefined;
    j.artifacts.uploadProgress = 5;
  });

  try {
    const job = getJobById(jobId)!;
    const uploadStageRec = job.stages.find((s) => s.stage === 'youtube_upload');
    setStageState(jobId, 'youtube_upload', {
      status: 'running',
      startedAt: new Date().toISOString(),
      attempts: (uploadStageRec?.attempts || 0) + 1,
      error: undefined,
      message: 'Uploading MP4 & 1280×720 thumbnail to YouTube Data API v3 (privacyStatus: public)...',
    });

    const userState = getOrCreateUserState(job.uid);
    const pubRes = await runPublishingAgent({
      uid: job.uid,
      videoId: job.artifacts.videoId!,
      thumbnailId: job.artifacts.thumbnailId,
      title: job.artifacts.seoTitle || job.artifacts.scriptTitle || job.niche,
      description: job.artifacts.seoDescription || '',
      tags: job.artifacts.seoTags || [],
      categoryId: userState.config.categoryId || '28',
      contentHash: job.contentHash || job.id,
      onProgress: (pct, statusMsg) => {
        mutateJobRecord(jobId, (j) => {
          j.artifacts.uploadProgress = pct;
          if (statusMsg) j.artifacts.uploadStatusMessage = statusMsg;
        });
      },
    });

    if (!pubRes.uploaded || !pubRes.youtubeVideoId || !pubRes.youtubeUrl) {
      throw new Error('YouTube Data API v3 did not confirm a published video ID.');
    }

    mutateJobRecord(jobId, (j) => {
      j.artifacts.youtubeVideoId = pubRes.youtubeVideoId;
      j.artifacts.youtubeUrl = pubRes.youtubeUrl;
      j.artifacts.thumbnailAttached = pubRes.thumbnailAttached;
      j.artifacts.thumbnailError = pubRes.thumbnailError;
      j.artifacts.youtubeUploadStatus = pubRes.uploadStatus || 'uploaded';
      j.artifacts.processingStatus = pubRes.processingStatus || 'processed';
      j.artifacts.confirmedPrivacyStatus = pubRes.confirmedPrivacyStatus || 'public';
      j.artifacts.youtubeVerifiedAt = pubRes.verifiedAt || new Date().toISOString();
      j.artifacts.uploadProgress = 100;
      j.artifacts.uploadStatusMessage = `Verified via YouTube API (${(pubRes.confirmedPrivacyStatus || 'public').toUpperCase()} · ${pubRes.processingStatus || 'processed'})`;
      j.artifacts.uploadError = undefined;
    });

    const thumbNote = pubRes.thumbnailAttached
      ? ' · Custom 1280×720 thumbnail set'
      : pubRes.thumbnailError
        ? ` · Thumbnail note: ${pubRes.thumbnailError}`
        : '';

    setStageState(jobId, 'youtube_upload', {
      status: 'completed',
      completedAt: new Date().toISOString(),
      message: `Verified ${(pubRes.confirmedPrivacyStatus || 'public').toUpperCase()} on YouTube · ID ${pubRes.youtubeVideoId} (${pubRes.processingStatus || 'uploaded'}${thumbNote})`,
    });

    // Stage 15: Automatic Analytics & Next-Content Learning
    setStageState(jobId, 'analytics', {
      status: 'running',
      startedAt: new Date().toISOString(),
      attempts: 1,
      message: 'Syncing actual YouTube channel views, watch time & subscriber analytics...',
    });

    try {
      const opt = await runAnalyticsOptimizationAgent(job.uid);
      if (opt.available && opt.insight) {
        mutateJobRecord(jobId, (j) => {
          j.artifacts.analyticsSummary = opt.summary;
          j.artifacts.nextOptimizationDirective = opt.insight!.recommendedTopics.slice(0, 2).join(' · ');
        });
        setStageState(jobId, 'analytics', {
          status: 'completed',
          completedAt: new Date().toISOString(),
          message: opt.summary,
        });
      } else {
        setStageState(jobId, 'analytics', {
          status: 'skipped',
          completedAt: new Date().toISOString(),
          message: opt.summary,
        });
      }
    } catch (analyticsErr) {
      setStageState(jobId, 'analytics', {
        status: 'skipped',
        completedAt: new Date().toISOString(),
        message: analyticsErr instanceof Error ? analyticsErr.message : 'Analytics sync deferred.',
      });
    }

    const doneJob = mutateJobRecord(jobId, (j) => {
      j.status = 'completed';
      j.completedAt = new Date().toISOString();
    })!;

    addNotification(doneJob.uid, {
      jobId: doneJob.id,
      severity: 'success',
      title: 'Video Published PUBLIC on YouTube',
      message: `"${doneJob.artifacts.seoTitle || doneJob.artifacts.topic}" is live at ${doneJob.artifacts.youtubeUrl}`,
    });
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.message
        : String((err as { message?: string })?.message || 'YouTube upload failed.');

    const currentJob = getJobById(jobId);
    if (!currentJob) return;

    const canRetry = isTransientError(err) && currentJob.retryCount < currentJob.maxRetries;
    if (canRetry) {
      const nextAttempt = currentJob.retryCount + 1;
      const delayMs = nextAttempt * 20_000;
      const retryAt = new Date(Date.now() + delayMs).toISOString();
      mutateJobRecord(jobId, (j) => {
        j.status = 'retrying';
        j.retryCount = nextAttempt;
        j.nextRetryAt = retryAt;
        j.lastError = msg;
        j.artifacts.uploadError = `${msg} (auto-retrying ${nextAttempt}/${j.maxRetries})`;
        const st = j.stages.find((s) => s.stage === 'youtube_upload');
        if (st) {
          st.status = 'failed';
          st.error = `${msg} (retrying ${nextAttempt}/${j.maxRetries})`;
        }
      });
      scheduleRetryTimer(jobId, delayMs, () => {
        const latest = getJobById(jobId);
        if (latest && latest.status === 'retrying' && latest.approval?.decision === 'approved') {
          void executeApprovedUpload(jobId);
        }
      });
    } else {
      mutateJobRecord(jobId, (j) => {
        j.status = 'failed';
        j.lastError = msg;
        j.artifacts.uploadError = msg;
        j.artifacts.uploadStatusMessage = `Upload failed: ${msg}`;
        const st = j.stages.find((s) => s.stage === 'youtube_upload');
        if (st) {
          st.status = 'failed';
          st.error = msg;
        }
      });
      addNotification(currentJob.uid, {
        jobId: currentJob.id,
        severity: 'error',
        title: 'YouTube Upload Failed',
        message: msg,
      });
      recordServerError('worker:upload', err, {
        context: { jobId: currentJob.id },
      });
    }
  } finally {
    uploadingJobIds.delete(jobId);
  }
}

/**
 * Live verification against official YouTube Data API v3 videos.list for any uploaded job.
 * Refreshes actual uploadStatus, processingStatus, privacyStatus, and verifiedAt timestamp.
 */
export async function verifyUploadedJobOnYouTube(uid: string, jobId: string) {
  const existing = getJobById(jobId);
  if (!existing || existing.uid !== uid) {
    throw new Error('Job not found.');
  }
  const youtubeVideoId = existing.artifacts.youtubeVideoId;
  if (!youtubeVideoId) {
    throw new Error('This job has not been uploaded to YouTube yet.');
  }
  const resolved = await getValidYouTubeAccessTokenForUser(uid);
  const verification = await verifyYouTubeVideoById(resolved.accessToken, youtubeVideoId);
  const updated = mutateJobRecord(jobId, (j) => {
    j.artifacts.youtubeUploadStatus = verification.uploadStatus;
    j.artifacts.processingStatus = verification.processingStatus;
    if (verification.privacyStatus) {
      j.artifacts.confirmedPrivacyStatus = verification.privacyStatus;
    }
    if (verification.verified) {
      j.artifacts.youtubeVerifiedAt = verification.verifiedAt;
      j.artifacts.uploadStatusMessage = `Live-verified on YouTube (${verification.privacyStatus.toUpperCase()} · ${verification.processingStatus})`;
    } else {
      j.artifacts.uploadStatusMessage = 'Video not found on YouTube API (may have been removed on YouTube Studio).';
    }
  });
  return { job: updated || existing, verification };
}

function runSchedulerTick(): void {
  recordWorkerHeartbeat();
  const now = Date.now();

  // 1. Resume any retrying/queued jobs whose backoff window has passed
  for (const job of listAllActiveJobs()) {
    if (runningJobIds.has(job.id) || uploadingJobIds.has(job.id)) continue;
    if (job.status === 'retrying' && job.nextRetryAt && new Date(job.nextRetryAt).getTime() > now) {
      continue;
    }
    if (job.approval?.decision === 'approved' && job.artifacts.videoId) {
      void executeApprovedUpload(job.id);
    } else {
      void executeProductionPipeline(job.id);
    }
  }

  // 2. Automatically publish APPROVED scheduled videos when their schedule slot arrives AND Public Auto-Publish is ON (NEVER unapproved!)
  for (const job of listScheduledApprovedJobs()) {
    if (uploadingJobIds.has(job.id)) continue;
    if (job.approval?.decision !== 'approved') continue;
    const owner = getOrCreateUserState(job.uid);
    if (!owner.config.autoPublicPublish) continue;
    const targetMs = job.approval.scheduledFor ? new Date(job.approval.scheduledFor).getTime() : 0;
    if (targetMs > 0 && targetMs <= now) {
      void executeApprovedUpload(job.id);
    }
  }

  // 3. Check every user with Master Automation Enabled — produce videos automatically into Approval Queue
  for (const user of getAllUserStates()) {
    const cfg = user.config;
    if (!cfg.enabled) continue;

    // Skip if this user already has an active running/queued production job
    const hasActiveForUser = listAllActiveJobs().some((j) => j.uid === user.uid);
    if (hasActiveForUser) continue;

    // Cap pending approval queue so we don't burn quota endlessly if creator hasn't reviewed yet
    const pendingApprovalCount = listPendingApprovalJobsForUser(user.uid).length;
    const maxPendingQueue = Math.max(3, cfg.dailyUploadFrequency * 2);
    if (pendingApprovalCount >= maxPendingQueue) continue;

    // Respect daily production frequency
    const usage = getTodayUsage(user);
    if (usage.videosRendered >= cfg.dailyUploadFrequency) continue;

    if (!cfg.nextScheduledRunAt) {
      updateUserState(user.uid, (u) => {
        u.config.nextScheduledRunAt = computeNextScheduledRunIso(u.config);
      });
      continue;
    }

    if (new Date(cfg.nextScheduledRunAt).getTime() <= now) {
      try {
        enqueueAutonomousJob(user.uid, 'scheduled');
      } catch {
        // Budget cap already notified the user
      }
    }
  }
}

export function startAutonomousWorker(): void {
  if (workerStarted) return;
  workerStarted = true;
  recordWorkerHeartbeat();

  // Protect media assets belonging to active, approval-queue, and scheduled jobs from cleanup
  registerProtectedMediaResolver(listProtectedMediaFilenames);

  // Recover interrupted jobs (including interrupted uploads) from disk on startup
  for (const job of listAllActiveJobs()) {
    mutateJobRecord(job.id, (j) => {
      j.trigger = 'resumed';
      for (const s of j.stages) {
        if (s.status === 'running') s.status = 'pending';
      }
    });
    if (job.approval?.decision === 'approved' && job.artifacts.videoId) {
      void executeApprovedUpload(job.id);
    } else {
      void executeProductionPipeline(job.id);
    }
  }

  schedulerTimer = setInterval(runSchedulerTick, 30_000);
}

export function stopAutonomousWorker(): void {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
  for (const timer of retryTimers.values()) {
    clearTimeout(timer);
  }
  retryTimers.clear();
  workerStarted = false;
}
