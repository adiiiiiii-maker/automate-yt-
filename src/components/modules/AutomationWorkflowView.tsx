import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock,
  Cpu,
  Download,
  ExternalLink,
  Globe,
  Loader2,
  Play,
  Power,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext';
import {
  AutonomousConfig,
  AutonomousJob,
  StudioLanguage,
  VideoFormat,
  YOUTUBE_CATEGORIES,
} from '../../types/studio';

const STAGE_META: Record<string, { label: string; agent: string }> = {
  topic_research: { label: '01 · Automatic Topic Research', agent: 'Research Agent' },
  content_planning: { label: '02 · Autonomous Content Planning', agent: 'Planning Agent' },
  script_generation: { label: '03 · Original Script Writing', agent: 'Script Agent' },
  voice_generation: { label: '04 · AI Voiceover Narration', agent: 'Voice Agent' },
  visual_generation: { label: '05 · Visual Scene Generation', agent: 'Video Generation Agent' },
  video_editing: { label: '06 · Video Editing & Sync', agent: 'Editing Agent' },
  subtitle_generation: { label: '07 · Automatic Subtitles (SRT)', agent: 'Editing Agent' },
  background_music: { label: '08 · Licensed Background Music', agent: 'Editing Agent' },
  thumbnail_creation: { label: '09 · Thumbnail Creation (1280×720)', agent: 'Thumbnail Agent' },
  seo_generation: { label: '10 · SEO Titles, Tags & Hashtags', agent: 'SEO Agent' },
  render_mp4: { label: '11 · Final MP4 Render', agent: 'Render Engine' },
  quality_check: { label: '12 · Automated Quality Check', agent: 'Quality Guard' },
  user_approval: { label: '13 · Creator Approval Gate (Approve / Reject)', agent: 'Approval Dashboard' },
  youtube_upload: { label: '14 · YouTube PUBLIC Upload & Processing', agent: 'Publishing Agent' },
  analytics: { label: '15 · Real Channel Analytics & Optimization', agent: 'Analytics Agent' },
  // Legacy persisted job stage aliases so older jobs in state.json never crash
  scheduled_publication: { label: '14 · Scheduled Publication', agent: 'Publishing Agent' },
  next_content_optimization: { label: '15 · Next Content Optimization', agent: 'Analytics Agent' },
};

function getStageMeta(stageKey: string): { label: string; agent: string } {
  if (STAGE_META[stageKey]) {
    return STAGE_META[stageKey];
  }
  const readable = stageKey
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
  return { label: readable || 'Pipeline Stage', agent: 'Autonomous Agent' };
}

const SPECIALIZED_AGENTS = [
  { name: 'Research Agent', role: 'Trending topic discovery, niche & competition scoring, avoids rejected topics', engineKey: 'gemini' },
  { name: 'Script Agent', role: 'Hooks, intros & scene-by-scene narration in English, Hindi & Marathi', engineKey: 'gemini' },
  { name: 'Voice Agent', role: 'Multilingual natural WAV narration synced to scene timings', engineKey: 'tts' },
  { name: 'Video Generation Agent', role: 'Scene visuals for 9:16 & 16:9 via Pixabay, Unsplash & Sharp compositor', engineKey: 'visuals' },
  { name: 'Editing Agent', role: 'FFmpeg H.264/AAC assembly, transitions, SRT subtitles & licensed BGM', engineKey: 'ffmpeg' },
  { name: 'Thumbnail Agent', role: 'High-CTR 1280×720 YouTube PNG compositing via Pixabay, Unsplash & Sharp', engineKey: 'visuals' },
  { name: 'SEO Agent', role: 'Optimized titles, timestamped descriptions, tags & hashtags', engineKey: 'gemini' },
  { name: 'Publishing Agent', role: 'Approved PUBLIC YouTube Data API v3 upload, thumbnail attach & verification', engineKey: 'youtube' },
  { name: 'Analytics Agent', role: 'Real YouTube Analytics pattern mining for next-cycle optimization', engineKey: 'youtube' },
] as const;

function stageStatusStyle(status: string): string {
  switch (status) {
    case 'completed':
      return 'text-emerald-400';
    case 'running':
    case 'uploading':
      return 'text-sky-400';
    case 'blocked':
    case 'skipped':
    case 'awaiting_approval':
    case 'approved_scheduled':
      return 'text-amber-400';
    case 'failed':
    case 'rejected':
      return 'text-rose-400';
    default:
      return 'text-zinc-500';
  }
}

export function AutomationWorkflowView() {
  const {
    user,
    loginWithGoogle,
    setActiveModule,
    serverConfig,
    ytChannel,
    autoConfig,
    autoJobs,
    pendingApprovalCount,
    todayUsage,
    analyticsInsight,
    toggleMasterAutomation,
    togglePublicAutoPublish,
    saveAutonomousConfig,
    triggerAutonomousJob,
    retryJob,
    cancelJob,
    runAnalyticsOptimizer,
    refreshAutonomousState,
  } = useStudio();

  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [launching, setLaunching] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [togglingPublic, setTogglingPublic] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [optimizing, setOptimizing] = useState(false);

  // Local editable form state synced from autoConfig
  const [preferredNiche, setPreferredNiche] = useState('Technology & AI Productivity');
  const [preferredLanguage, setPreferredLanguage] = useState<StudioLanguage>('English');
  const [contentType, setContentType] = useState<'shorts' | 'long' | 'both'>('shorts');
  const [videoDuration, setVideoDuration] = useState('45 seconds (YouTube Short)');
  const [dailyUploadFrequency, setDailyUploadFrequency] = useState(1);
  const [scheduleSlotsText, setScheduleSlotsText] = useState('14:00');
  const [dailyMaxGeminiCalls, setDailyMaxGeminiCalls] = useState(40);
  const [dailyMaxUploads, setDailyMaxUploads] = useState(3);
  const [dailyBudgetUsdCap, setDailyBudgetUsdCap] = useState(2);
  const [categoryId, setCategoryId] = useState('28');
  const [autoPublicPublish, setAutoPublicPublish] = useState(true);

  useEffect(() => {
    if (!autoConfig) return;
    setPreferredNiche(autoConfig.preferredNiche);
    setPreferredLanguage(autoConfig.preferredLanguage);
    setContentType(autoConfig.contentType);
    setVideoDuration(autoConfig.videoDuration);
    setDailyUploadFrequency(autoConfig.dailyUploadFrequency);
    setScheduleSlotsText(autoConfig.publishScheduleTimes.join(', '));
    setDailyMaxGeminiCalls(autoConfig.dailyMaxGeminiCalls);
    setDailyMaxUploads(autoConfig.dailyMaxUploads);
    setDailyBudgetUsdCap(autoConfig.dailyBudgetUsdCap);
    setCategoryId(autoConfig.categoryId);
    setAutoPublicPublish(autoConfig.autoPublicPublish);
  }, [autoConfig]);

  const activeJob: AutonomousJob | null =
    autoJobs.find((j) => j.id === selectedJobId) || autoJobs[0] || null;

  const handleToggle = async () => {
    setToggling(true);
    try {
      await toggleMasterAutomation(!(autoConfig?.enabled ?? false));
    } finally {
      setToggling(false);
    }
  };

  const handleTogglePublic = async () => {
    setTogglingPublic(true);
    try {
      await togglePublicAutoPublish(!(autoConfig?.autoPublicPublish ?? true));
    } finally {
      setTogglingPublic(false);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingConfig(true);
    try {
      const times = scheduleSlotsText
        .split(',')
        .map((s) => s.trim())
        .filter((s) => /^\d{2}:\d{2}$/.test(s));
      const patch: Partial<AutonomousConfig> = {
        preferredNiche: preferredNiche.trim() || 'Technology & AI Productivity',
        preferredLanguage,
        contentType,
        videoDuration,
        dailyUploadFrequency,
        publishScheduleTimes: times.length > 0 ? times : ['14:00'],
        dailyMaxGeminiCalls,
        dailyMaxUploads,
        dailyBudgetUsdCap,
        categoryId,
        autoPublicPublish,
      };
      await saveAutonomousConfig(patch);
    } finally {
      setSavingConfig(false);
    }
  };

  const handleRunCycleNow = async () => {
    setLaunching(true);
    try {
      const format: VideoFormat =
        contentType === 'shorts' ? '9:16' : contentType === 'long' ? '16:9' : '9:16';
      const job = await triggerAutonomousJob({
        niche: preferredNiche.trim() || undefined,
        language: preferredLanguage,
        format,
        videoDuration,
      });
      if (job) setSelectedJobId(job.id);
    } finally {
      setLaunching(false);
    }
  };

  const handleOptimizeNow = async () => {
    setOptimizing(true);
    try {
      await runAnalyticsOptimizer();
    } finally {
      setOptimizing(false);
    }
  };

  if (!user) {
    return (
      <div className="space-y-6">
        <div className="border-b border-white/[0.08] pb-5">
          <h2 className="text-xl font-display font-bold text-white">Autonomous AI Engine</h2>
          <p className="text-xs text-zinc-400 mt-1">
            End-to-end 15-stage autonomous YouTube pipeline: 12 automatic AI production stages → Creator Approval Dashboard → PUBLIC YouTube upload → Analytics optimization.
          </p>
        </div>

        <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-10 text-center space-y-4">
          <Cpu className="w-8 h-8 text-[#E11D48] mx-auto" />
          <div className="space-y-1">
            <h3 className="text-base font-display font-semibold text-white">
              Sign in with Google to Activate Autonomous Operations
            </h3>
            <p className="text-xs text-zinc-400 max-w-md mx-auto leading-relaxed">
              Sign in with Google to initialize your persistent background job worker, encrypted YouTube OAuth connection, daily schedule, and autonomous AI agent pipeline.
            </p>
          </div>
          <button
            onClick={() => void loginWithGoogle()}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-medium bg-[#E11D48] hover:bg-[#BE123C] text-white rounded-lg"
          >
            Sign in with Google
          </button>
        </div>
      </div>
    );
  }

  const isAutomationOn = Boolean(autoConfig?.enabled);
  const isPublicPublishOn = autoConfig?.autoPublicPublish ?? true;

  return (
    <div className="space-y-6">
      {/* Master Command Header */}
      <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 flex flex-col xl:flex-row xl:items-center justify-between gap-5">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="font-mono text-zinc-400">
              Worker: {serverConfig?.workerRunning ? 'Running (30s scheduler)' : 'Initializing'}
            </span>
            <span className="text-zinc-700">·</span>
            <span className="font-mono text-zinc-400">
              Channel: {ytChannel ? ytChannel.title : 'Connect YouTube for PUBLIC uploads'}
            </span>
            {pendingApprovalCount > 0 && (
              <>
                <span className="text-zinc-700">·</span>
                <button
                  onClick={() => setActiveModule('approval')}
                  className="font-mono text-amber-300 hover:text-amber-200 underline underline-offset-2"
                >
                  {pendingApprovalCount} video(s) awaiting approval →
                </button>
              </>
            )}
          </div>
          <h2 className="text-xl font-display font-bold text-white">
            Autonomous AI YouTube Engine
          </h2>
          <p className="text-xs text-zinc-400">
            {isAutomationOn && autoConfig?.nextScheduledRunAt
              ? `Active schedule · Next autonomous run: ${new Date(autoConfig.nextScheduledRunAt).toLocaleString()} · Approved upload visibility: ${isPublicPublishOn ? 'PUBLIC (Default)' : 'Paused'}`
              : 'Scheduler paused. Turn Automation ON for recurring daily creation into your Approval Dashboard, or run a cycle on demand right now.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            onClick={() => void handleToggle()}
            disabled={toggling}
            className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
              isAutomationOn
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25'
                : 'bg-[#161922] border-white/[0.12] text-zinc-200 hover:text-white hover:bg-[#1E222E]'
            }`}
          >
            <Power className="w-3.5 h-3.5" />
            {isAutomationOn ? 'AUTOMATION ON' : 'AUTOMATION OFF'}
          </button>

          <button
            onClick={() => void handleTogglePublic()}
            disabled={togglingPublic}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
              isPublicPublishOn
                ? 'bg-sky-500/15 border-sky-500/40 text-sky-300 hover:bg-sky-500/25'
                : 'bg-[#161922] border-white/[0.12] text-zinc-300 hover:text-white'
            }`}
          >
            <Globe className="w-3.5 h-3.5" />
            {isPublicPublishOn ? 'Public Publish ON' : 'Public Publish OFF'}
          </button>

          <button
            onClick={() => void handleRunCycleNow()}
            disabled={launching}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[#E11D48] hover:bg-[#BE123C] disabled:opacity-50 text-white rounded-lg transition-colors whitespace-nowrap"
          >
            {launching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
            {launching ? 'Queuing Cycle...' : 'Run Autonomous Cycle Now'}
          </button>

          <button
            onClick={() => void handleOptimizeNow()}
            disabled={optimizing}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 rounded-lg transition-colors whitespace-nowrap"
          >
            {optimizing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BarChart3 className="w-3.5 h-3.5" />}
            Optimize Strategy
          </button>
        </div>
      </div>

      {/* Daily Quotas & Budget Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-4 space-y-1">
          <div className="text-xs text-zinc-400">Daily Gemini Calls</div>
          <div className="text-xl font-mono font-semibold tabular-nums text-white">
            {todayUsage?.geminiCalls ?? 0}{' '}
            <span className="text-xs text-zinc-500">/ {autoConfig?.dailyMaxGeminiCalls ?? 40}</span>
          </div>
          <div className="text-[11px] text-zinc-500">Free-tier gemini-4-hydrogen</div>
        </div>
        <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-4 space-y-1">
          <div className="text-xs text-zinc-400">Videos Rendered Today</div>
          <div className="text-xl font-mono font-semibold tabular-nums text-white">
            {todayUsage?.videosRendered ?? 0}
          </div>
          <div className="text-[11px] text-zinc-500">FFmpeg H.264/AAC + SRT</div>
        </div>
        <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-4 space-y-1">
          <div className="text-xs text-zinc-400">Daily YouTube Uploads</div>
          <div className="text-xl font-mono font-semibold tabular-nums text-white">
            {todayUsage?.uploads ?? 0}{' '}
            <span className="text-xs text-zinc-500">/ {autoConfig?.dailyMaxUploads ?? 3}</span>
          </div>
          <div className="text-[11px] text-zinc-500">Duplicate-hash guarded</div>
        </div>
        <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-4 space-y-1">
          <div className="text-xs text-zinc-400">Approval &amp; Publish Policy</div>
          <div className="text-xl font-mono font-semibold text-white">
            {isPublicPublishOn ? 'PUBLIC' : 'Paused'}
          </div>
          <div className="text-[11px] text-zinc-500">
            Approval required · {pendingApprovalCount} pending
          </div>
        </div>
      </div>

      {/* Main Workspace: 15-Stage Live Pipeline Monitor + Job Output Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left 7 cols: 15-Stage Live Pipeline Monitor */}
        <div className="lg:col-span-7 bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/[0.08]">
            <div>
              <h3 className="text-sm font-display font-semibold text-white">
                15-Stage Autonomous Pipeline Monitor
              </h3>
              <p className="text-[11px] text-zinc-400 mt-0.5">
                {activeJob
                  ? `Job ${activeJob.id} · ${activeJob.niche} · ${activeJob.format} · ${activeJob.language}`
                  : 'Click "Run Autonomous Cycle Now" to run all 12 production stages and deliver to your Approval Dashboard.'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {activeJob && activeJob.status === 'awaiting_approval' && (
                <button
                  onClick={() => setActiveModule('approval')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white rounded-md whitespace-nowrap"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Approve / Reject
                </button>
              )}
              {activeJob && (activeJob.status === 'failed' || activeJob.status === 'completed_with_warnings') && (
                <button
                  onClick={() => void retryJob(activeJob.id)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white/[0.08] hover:bg-white/[0.14] text-white rounded-md whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" />
                  Retry
                </button>
              )}
              {activeJob && (activeJob.status === 'queued' || activeJob.status === 'running' || activeJob.status === 'retrying') && (
                <button
                  onClick={() => void cancelJob(activeJob.id)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-rose-950/50 hover:bg-rose-900/60 border border-rose-500/30 text-rose-200 rounded-md whitespace-nowrap"
                >
                  <XCircle className="w-3 h-3" />
                  Cancel
                </button>
              )}
              <button
                onClick={() => void refreshAutonomousState()}
                className="p-1.5 text-zinc-400 hover:text-white rounded-md hover:bg-white/[0.06]"
                title="Refresh job state"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {!activeJob ? (
            <div className="py-12 text-center space-y-3">
              <p className="text-xs text-zinc-400 max-w-sm mx-auto">
                No autonomous jobs have run yet. Launch a cycle to observe Research → Planning → Script → Voice → Visuals → Editing → Subtitles → BGM → Thumbnail → SEO → Quality Check → Render → Approval Dashboard → PUBLIC Upload.
              </p>
              <button
                onClick={() => void handleRunCycleNow()}
                disabled={launching}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[#E11D48] hover:bg-[#BE123C] text-white rounded-lg"
              >
                <Play className="w-3.5 h-3.5" />
                Launch First Autonomous Cycle
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {activeJob.status === 'awaiting_approval' && (
                <div className="bg-amber-950/30 border border-amber-500/35 rounded-lg px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="text-xs text-amber-200">
                    All 12 automatic production stages succeeded. Review this video in <strong>Approval Dashboard</strong> to click <strong>APPROVE &amp; UPLOAD (PUBLIC)</strong> or <strong>REJECT</strong>.
                  </div>
                  <button
                    onClick={() => setActiveModule('approval')}
                    className="px-3 py-1.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white rounded-md whitespace-nowrap shrink-0"
                  >
                    Open Approval Dashboard
                  </button>
                </div>
              )}

              {activeJob.lastError && (
                <div className="bg-rose-950/30 border border-rose-500/30 rounded-lg px-3.5 py-2.5 text-xs text-rose-300">
                  {activeJob.lastError}
                </div>
              )}

              <div className="divide-y divide-white/[0.06]">
                {activeJob.stages.map((st) => {
                  const meta = getStageMeta(st.stage);
                  return (
                    <div key={st.stage} className="py-2.5 flex items-start justify-between gap-4">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <div className="mt-0.5 shrink-0">
                          {st.status === 'completed' ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                          ) : st.status === 'running' ? (
                            <Loader2 className="w-4 h-4 text-sky-400 animate-spin" />
                          ) : st.status === 'failed' ? (
                            <XCircle className="w-4 h-4 text-rose-400" />
                          ) : st.status === 'blocked' || st.status === 'skipped' ? (
                            <AlertTriangle className="w-4 h-4 text-amber-400" />
                          ) : (
                            <Clock className="w-4 h-4 text-zinc-600" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-medium text-zinc-100">{meta.label}</span>
                            <span className="text-[11px] text-zinc-500">{meta.agent}</span>
                          </div>
                          {(st.message || st.error) && (
                            <p className={`text-[11px] mt-0.5 leading-relaxed ${st.error ? 'text-rose-300' : 'text-zinc-400'}`}>
                              {st.error || st.message}
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className={`text-[11px] font-mono ${stageStatusStyle(st.status)}`}>
                          {st.status}
                        </div>
                        {st.attempts > 1 && (
                          <div className="text-[10px] font-mono text-zinc-500">try {st.attempts}</div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Produced Artifacts Preview & Download */}
              {(activeJob.artifacts.videoUrl || activeJob.artifacts.thumbnailUrl || activeJob.artifacts.audioUrl || activeJob.artifacts.youtubeUrl) && (
                <div className="pt-4 border-t border-white/[0.08] space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-display font-semibold text-white">
                      Generated Pipeline Assets
                    </h4>
                    <div className="flex flex-wrap items-center gap-2">
                      {activeJob.artifacts.youtubeUrl && (
                        <a
                          href={activeJob.artifacts.youtubeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-[#E11D48] hover:bg-[#BE123C] text-white rounded-md"
                        >
                          Open on YouTube <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                      {activeJob.artifacts.videoUrl && (
                        <a
                          href={`${activeJob.artifacts.videoUrl}?download=1`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs bg-white/[0.07] hover:bg-white/[0.13] text-zinc-200 rounded-md"
                        >
                          <Download className="w-3 h-3" /> MP4
                        </a>
                      )}
                      {activeJob.artifacts.srtUrl && (
                        <a
                          href={`${activeJob.artifacts.srtUrl}?download=1`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs bg-white/[0.07] hover:bg-white/[0.13] text-zinc-200 rounded-md"
                        >
                          <Download className="w-3 h-3" /> SRT
                        </a>
                      )}
                      {activeJob.artifacts.thumbnailUrl && (
                        <a
                          href={`${activeJob.artifacts.thumbnailUrl}?download=1`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs bg-white/[0.07] hover:bg-white/[0.13] text-zinc-200 rounded-md"
                        >
                          <Download className="w-3 h-3" /> Thumbnail PNG
                        </a>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {activeJob.artifacts.videoUrl && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] text-zinc-500">
                          Rendered Video ({activeJob.format} · {activeJob.artifacts.visualProvider || 'sharp'})
                        </div>
                        <video
                          src={activeJob.artifacts.videoUrl}
                          controls
                          className="w-full max-h-60 rounded-lg bg-black border border-white/[0.08]"
                        />
                      </div>
                    )}
                    {activeJob.artifacts.thumbnailUrl && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] text-zinc-500">Autonomous 1280×720 Thumbnail</div>
                        <img
                          src={activeJob.artifacts.thumbnailUrl}
                          alt={activeJob.artifacts.seoTitle || 'Autonomous thumbnail'}
                          className="w-full aspect-video rounded-lg object-cover border border-white/[0.08]"
                        />
                      </div>
                    )}
                  </div>

                  {activeJob.artifacts.audioUrl && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] text-zinc-500">
                        Voiceover Narration ({activeJob.artifacts.audioDurationSec || 0}s WAV)
                      </div>
                      <audio src={activeJob.artifacts.audioUrl} controls className="w-full h-9" />
                    </div>
                  )}

                  {activeJob.artifacts.seoTitle && (
                    <div className="bg-[#0A0B0E] border border-white/[0.08] rounded-lg p-3.5 space-y-1.5 text-xs">
                      <div className="font-semibold text-white">{activeJob.artifacts.seoTitle}</div>
                      {activeJob.artifacts.seoHashtags && activeJob.artifacts.seoHashtags.length > 0 && (
                        <div className="text-[11px] text-sky-400 font-mono">
                          {activeJob.artifacts.seoHashtags.join(' ')}
                        </div>
                      )}
                      {activeJob.artifacts.uploadSkippedReason && (
                        <div className="text-[11px] text-amber-300 pt-1">
                          Upload status: {activeJob.artifacts.uploadSkippedReason}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right 5 cols: Autonomous Engine Settings Form */}
        <form
          onSubmit={handleSaveConfig}
          className="lg:col-span-5 bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-4 h-fit"
        >
          <div className="pb-3 border-b border-white/[0.08]">
            <h3 className="text-sm font-display font-semibold text-white">
              Autonomous Schedule &amp; Policy Settings
            </h3>
            <p className="text-[11px] text-zinc-400 mt-0.5">
              Persisted on the backend worker so scheduled runs continue automatically.
            </p>
          </div>

          <div className="space-y-3">
            <div className="space-y-1">
              <label className="text-xs text-zinc-400">Preferred Niche</label>
              <input
                type="text"
                value={preferredNiche}
                onChange={(e) => setPreferredNiche(e.target.value)}
                placeholder="e.g. AI Productivity, Space Science, Marathi Tech News"
                className="w-full h-9 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-xs text-white"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs text-zinc-400">Preferred Language</label>
                <select
                  value={preferredLanguage}
                  onChange={(e) => setPreferredLanguage(e.target.value as StudioLanguage)}
                  className="w-full h-9 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-xs text-white"
                >
                  <option value="English">English</option>
                  <option value="Hindi">Hindi (हिन्दी)</option>
                  <option value="Marathi">Marathi (मराठी)</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs text-zinc-400">Content Format Mix</label>
                <select
                  value={contentType}
                  onChange={(e) => setContentType(e.target.value as 'shorts' | 'long' | 'both')}
                  className="w-full h-9 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-xs text-white"
                >
                  <option value="shorts">YouTube Shorts (9:16)</option>
                  <option value="long">Long Videos (16:9)</option>
                  <option value="both">Both (Alternate 9:16 &amp; 16:9)</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs text-zinc-400">Target Video Duration</label>
                <select
                  value={videoDuration}
                  onChange={(e) => setVideoDuration(e.target.value)}
                  className="w-full h-9 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-xs text-white"
                >
                  <option value="30 seconds (YouTube Short)">30s Short</option>
                  <option value="45 seconds (YouTube Short)">45s Short</option>
                  <option value="60 seconds">60s Short / Explainer</option>
                  <option value="2 minutes">2 min Explainer</option>
                  <option value="3 minutes">3 min Deep Dive</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs text-zinc-400">Daily Upload Frequency</label>
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={dailyUploadFrequency}
                  onChange={(e) => setDailyUploadFrequency(Number(e.target.value))}
                  className="w-full h-9 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-xs font-mono text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs text-zinc-400">Schedule Slots (HH:MM UTC)</label>
                <input
                  type="text"
                  value={scheduleSlotsText}
                  onChange={(e) => setScheduleSlotsText(e.target.value)}
                  placeholder="09:00, 14:00, 19:00"
                  className="w-full h-9 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-xs font-mono text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs text-zinc-400">YouTube Category</label>
                <select
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  className="w-full h-9 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-xs text-white"
                >
                  {YOUTUBE_CATEGORIES.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5 pt-1">
              <div className="space-y-1">
                <label className="text-[11px] text-zinc-400">Max AI Calls/d</label>
                <input
                  type="number"
                  min={10}
                  max={200}
                  value={dailyMaxGeminiCalls}
                  onChange={(e) => setDailyMaxGeminiCalls(Number(e.target.value))}
                  className="w-full h-8 px-2.5 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-xs font-mono text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-zinc-400">Max Uploads/d</label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={dailyMaxUploads}
                  onChange={(e) => setDailyMaxUploads(Number(e.target.value))}
                  className="w-full h-8 px-2.5 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-xs font-mono text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-zinc-400">Budget Cap ($)</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.5}
                  value={dailyBudgetUsdCap}
                  onChange={(e) => setDailyBudgetUsdCap(Number(e.target.value))}
                  className="w-full h-8 px-2.5 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-xs font-mono text-white"
                />
              </div>
            </div>

            {/* Public Auto-Publishing & Mandatory Approval Policy */}
            <div className="p-3.5 rounded-lg bg-[#0A0B0E] border border-white/[0.1] space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                Approval &amp; Public Publishing Policy
              </div>
              <label className="flex items-start gap-2.5 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoPublicPublish}
                  onChange={(e) => setAutoPublicPublish(e.target.checked)}
                  className="mt-0.5 accent-[#E11D48]"
                />
                <span>
                  Publish approved videos as <strong>PUBLIC</strong> automatically via YouTube Data API v3. Unapproved videos are never uploaded and always wait in the <strong>Approval Dashboard</strong>.
                </span>
              </label>
            </div>
          </div>

          <button
            type="submit"
            disabled={savingConfig}
            className="w-full h-9 inline-flex items-center justify-center gap-2 bg-white/[0.08] hover:bg-white/[0.14] text-white text-xs font-medium rounded-lg transition-colors"
          >
            <Save className="w-3.5 h-3.5" />
            {savingConfig ? 'Saving Settings...' : 'Save Autonomous Settings'}
          </button>
        </form>
      </div>

      {/* 9 Specialized AI Agents Fleet */}
      <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-display font-semibold text-white">
              9 Specialized Autonomous AI Agents
            </h3>
            <p className="text-[11px] text-zinc-400 mt-0.5">
              Each stage runs server-side with live provider readiness and automatic retry handling.
            </p>
          </div>
          {analyticsInsight && (
            <span className="text-[11px] font-mono text-emerald-400">
              Next-content directive active ({analyticsInsight.recommendedFormat})
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {SPECIALIZED_AGENTS.map((agent) => {
            let statusText = 'Ready';
            let statusClass = 'text-emerald-400';
            if (agent.engineKey === 'gemini' || agent.engineKey === 'tts') {
              if (!serverConfig?.geminiConfigured) {
                statusText = 'Needs GEMINI_API_KEY';
                statusClass = 'text-amber-400';
              } else {
                statusText = agent.engineKey === 'tts' ? 'gemini-3.8-tts' : 'gemini-4-hydrogen';
              }
            } else if (agent.engineKey === 'ffmpeg') {
              statusText = serverConfig?.ffmpegAvailable ? 'FFmpeg 4.4 Ready' : 'FFmpeg Missing';
              statusClass = serverConfig?.ffmpegAvailable ? 'text-emerald-400' : 'text-rose-400';
            } else if (agent.engineKey === 'visuals') {
              const activeStock = (serverConfig?.mediaProviders || [])
                .filter((p) => p.id !== 'sharp-original' && p.available)
                .map((p) => p.name.split(' ')[0]);
              statusText =
                activeStock.length > 0 ? `${activeStock.slice(0, 2).join('/')} + Sharp` : 'Sharp Graphics';
            } else if (agent.engineKey === 'youtube') {
              if (ytChannel) {
                statusText = 'YouTube Connected';
              } else if (serverConfig?.youtubeOAuthConfigured) {
                statusText = 'Connect YouTube';
                statusClass = 'text-sky-400';
              } else {
                statusText = 'Needs OAuth Secrets';
                statusClass = 'text-amber-400';
              }
            }
            return (
              <div
                key={agent.name}
                className="bg-[#0A0B0E] border border-white/[0.07] rounded-lg p-3.5 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-zinc-100">{agent.name}</span>
                  <span className={`text-[11px] font-mono ${statusClass}`}>{statusText}</span>
                </div>
                <p className="text-[11px] text-zinc-500 leading-relaxed">{agent.role}</p>
              </div>
            );
          })}
        </div>
      </div>

      {/* Persistent Job History Table */}
      <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-display font-semibold text-white">
            Persistent Background Job History
          </h3>
          <span className="text-xs font-mono tabular-nums text-zinc-500">{autoJobs.length} jobs</span>
        </div>

        {autoJobs.length === 0 ? (
          <p className="text-xs text-zinc-500">
            Completed, retrying, and interrupted background jobs will appear here automatically.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/[0.08] text-[11px] text-zinc-500">
                  <th className="py-2 pr-4 font-medium">Job / Topic</th>
                  <th className="py-2 pr-4 font-medium">Format</th>
                  <th className="py-2 pr-4 font-medium">Stage</th>
                  <th className="py-2 pr-4 font-medium">Status</th>
                  <th className="py-2 pr-4 font-medium">Created</th>
                  <th className="py-2 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] text-xs">
                {autoJobs.map((job) => {
                  const isSelected = activeJob?.id === job.id;
                  return (
                    <tr
                      key={job.id}
                      onClick={() => setSelectedJobId(job.id)}
                      className={`cursor-pointer transition-colors ${
                        isSelected ? 'bg-white/[0.05]' : 'hover:bg-white/[0.02]'
                      }`}
                    >
                      <td className="py-2.5 pr-4">
                        <div className="font-medium text-zinc-100 truncate max-w-xs">
                          {job.artifacts.seoTitle || job.artifacts.topic || job.niche}
                        </div>
                        <div className="text-[11px] font-mono text-zinc-500">
                          {job.id} · {job.trigger}
                        </div>
                      </td>
                      <td className="py-2.5 pr-4 whitespace-nowrap text-zinc-300 font-mono">
                        {job.format} · {job.language}
                      </td>
                      <td className="py-2.5 pr-4 whitespace-nowrap text-zinc-400">
                        {job.currentStage.replace(/_/g, ' ')}
                      </td>
                      <td className="py-2.5 pr-4 whitespace-nowrap">
                        <span className={`font-mono text-[11px] ${stageStatusStyle(job.status === 'completed_with_warnings' ? 'blocked' : job.status)}`}>
                          {job.status.replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td className="py-2.5 pr-4 whitespace-nowrap font-mono tabular-nums text-zinc-500">
                        {new Date(job.createdAt).toLocaleString([], {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>
                      <td className="py-2.5 text-right whitespace-nowrap">
                        {job.status === 'failed' ? (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              void retryJob(job.id);
                            }}
                            className="px-2.5 py-1 text-[11px] bg-white/[0.08] hover:bg-white/[0.14] text-white rounded"
                          >
                            Retry
                          </button>
                        ) : (
                          <span className="text-[11px] text-zinc-400">Inspect</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
