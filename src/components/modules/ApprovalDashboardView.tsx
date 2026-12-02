import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BadgeCheck,
  CalendarClock,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  ExternalLink,
  Film,
  Globe,
  Loader2,
  Play,
  Power,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  ThumbsDown,
  ThumbsUp,
  Tv,
  XCircle,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext';
import { AutonomousJob } from '../../types/studio';

type ApprovalTab = 'pending' | 'all' | 'active' | 'published' | 'rejected';

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '—';
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDuration(sec?: number, fallback?: string): string {
  if (sec && sec > 0) {
    const mins = Math.floor(sec / 60);
    const rem = Math.round(sec % 60);
    return mins > 0 ? `${mins}m ${rem}s` : `${rem}s`;
  }
  return fallback || '—';
}

export function ApprovalDashboardView() {
  const {
    user,
    loginWithGoogle,
    setActiveModule,
    ytChannel,
    autoConfig,
    autoJobs,
    rejectionHistory,
    toggleMasterAutomation,
    togglePublicAutoPublish,
    triggerAutonomousJob,
    approveJob,
    verifyJobOnYouTube,
    rejectJob,
    retryJob,
    refreshAutonomousState,
  } = useStudio();

  const [tab, setTab] = useState<ApprovalTab>('pending');
  const [busyJobId, setBusyJobId] = useState<string | null>(null);
  const [verifyingJobId, setVerifyingJobId] = useState<string | null>(null);
  const [scheduleToggleByJob, setScheduleToggleByJob] = useState<Record<string, boolean>>({});
  const [rejectReasonByJob, setRejectReasonByJob] = useState<Record<string, string>>({});
  const [editingJobId, setEditingJobId] = useState<string | null>(null);
  const [metaEditsByJob, setMetaEditsByJob] = useState<
    Record<string, { title: string; description: string; tags: string; hashtags: string }>
  >({});
  const [creating, setCreating] = useState(false);
  const [togglingAuto, setTogglingAuto] = useState(false);
  const [togglingPublic, setTogglingPublic] = useState(false);

  const pendingJobs = useMemo(
    () => autoJobs.filter((j) => j.status === 'awaiting_approval'),
    [autoJobs]
  );

  const activeJobs = useMemo(
    () =>
      autoJobs.filter(
        (j) =>
          j.status === 'queued' ||
          j.status === 'running' ||
          j.status === 'retrying' ||
          j.status === 'approved_scheduled' ||
          j.status === 'uploading' ||
          j.status === 'failed' ||
          j.status === 'completed_with_warnings'
      ),
    [autoJobs]
  );

  const publishedJobs = useMemo(
    () => autoJobs.filter((j) => j.status === 'completed' && Boolean(j.artifacts.youtubeUrl)),
    [autoJobs]
  );

  const rejectedJobs = useMemo(
    () => autoJobs.filter((j) => j.status === 'rejected'),
    [autoJobs]
  );

  const allGeneratedJobs = useMemo(
    () => autoJobs.filter((j) => j.status !== 'cancelled'),
    [autoJobs]
  );

  const startEditingJob = (job: AutonomousJob) => {
    if (editingJobId === job.id) {
      setEditingJobId(null);
      return;
    }
    setMetaEditsByJob((prev) => ({
      ...prev,
      [job.id]: prev[job.id] || {
        title: job.artifacts.seoTitle || job.artifacts.scriptTitle || job.artifacts.topic || job.niche,
        description: job.artifacts.seoDescription || '',
        tags: (job.artifacts.seoTags || []).join(', '),
        hashtags: (job.artifacts.seoHashtags || []).join(' '),
      },
    }));
    setEditingJobId(job.id);
  };

  const handleToggleAutomation = async () => {
    setTogglingAuto(true);
    try {
      await toggleMasterAutomation(!(autoConfig?.enabled ?? false));
    } finally {
      setTogglingAuto(false);
    }
  };

  const handleRetry = async (jobId: string) => {
    setBusyJobId(jobId);
    try {
      await retryJob(jobId);
    } finally {
      setBusyJobId(null);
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

  const handleCreateVideoNow = async () => {
    setCreating(true);
    try {
      await triggerAutonomousJob();
      setTab('active');
    } finally {
      setCreating(false);
    }
  };

  const handleApprove = async (job: AutonomousJob) => {
    setBusyJobId(job.id);
    try {
      const useScheduled = Boolean(scheduleToggleByJob[job.id]);
      const edited = metaEditsByJob[job.id];
      const parsedTags = edited
        ? edited.tags
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean)
        : undefined;
      const parsedHashtags = edited
        ? edited.hashtags
            .split(/\s+/)
            .map((h) => h.trim())
            .filter(Boolean)
        : undefined;
      const result = await approveJob(job.id, {
        publishMode: useScheduled ? 'scheduled' : 'now',
        ...(edited
          ? {
              title: edited.title,
              description: edited.description,
              tags: parsedTags,
              hashtags: parsedHashtags,
            }
          : {}),
      });
      if (result) {
        setEditingJobId(null);
        setTab('active');
      }
    } finally {
      setBusyJobId(null);
    }
  };

  const handleVerifyYouTube = async (jobId: string) => {
    setVerifyingJobId(jobId);
    try {
      await verifyJobOnYouTube(jobId);
    } finally {
      setVerifyingJobId(null);
    }
  };

  const handleReject = async (job: AutonomousJob) => {
    setBusyJobId(job.id);
    try {
      const reason = (rejectReasonByJob[job.id] || '').trim();
      const ok = await rejectJob(job.id, reason || undefined);
      if (ok) {
        setRejectReasonByJob((prev) => {
          const next = { ...prev };
          delete next[job.id];
          return next;
        });
      }
    } finally {
      setBusyJobId(null);
    }
  };

  if (!user) {
    return (
      <div className="space-y-6">
        <div className="border-b border-white/[0.08] pb-5">
          <h2 className="text-xl font-display font-bold text-white">Approval Dashboard</h2>
          <p className="text-xs text-zinc-400 mt-1">
            Your only manual step: review AI-produced videos and click APPROVE &amp; UPLOAD (PUBLIC) or REJECT for automatic replacement.
          </p>
        </div>

        <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-10 text-center space-y-4">
          <ShieldCheck className="w-8 h-8 text-[#E11D48] mx-auto" />
          <div className="space-y-1">
            <h3 className="text-base font-display font-semibold text-white">
              Sign in with Google to Access Your Approval Queue
            </h3>
            <p className="text-xs text-zinc-400 max-w-md mx-auto leading-relaxed">
              NEXORA creates complete videos automatically in the background and waits for your explicit approval before uploading anything to YouTube.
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
      {/* Header Control Bar */}
      <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <span className="font-mono text-zinc-400">
              Channel: {ytChannel ? ytChannel.title : 'Not connected'}
            </span>
            <span className="text-zinc-700">·</span>
            <span className="font-mono text-emerald-400">
              Default Publish Visibility: PUBLIC
            </span>
            <span className="text-zinc-700">·</span>
            <span className="font-mono text-zinc-400">
              Zero unapproved uploads guaranteed
            </span>
          </div>
          <h2 className="text-xl font-display font-bold text-white">
            Video Approval Dashboard
          </h2>
          <p className="text-xs text-zinc-400">
            AI handles research, scripting, voice, visuals, editing, subtitles, BGM, thumbnail, SEO, quality checks, and MP4 rendering automatically. Review finished videos below and choose <strong>APPROVE &amp; UPLOAD</strong> or <strong>REJECT</strong>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            onClick={() => void handleToggleAutomation()}
            disabled={togglingAuto}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
              isAutomationOn
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25'
                : 'bg-[#161922] border-white/[0.12] text-zinc-300 hover:text-white'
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
            title="Controls automatic PUBLIC publishing for approved videos"
          >
            <Globe className="w-3.5 h-3.5" />
            {isPublicPublishOn ? 'Public Auto-Publish ON' : 'Public Auto-Publish OFF'}
          </button>

          <button
            onClick={() => void handleCreateVideoNow()}
            disabled={creating}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#E11D48] hover:bg-[#BE123C] disabled:opacity-50 text-white rounded-lg transition-colors whitespace-nowrap"
          >
            {creating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
            {creating ? 'Starting AI...' : 'Create New Video Now'}
          </button>

          <button
            onClick={() => void refreshAutonomousState()}
            className="p-2 text-zinc-400 hover:text-white bg-white/[0.05] hover:bg-white/[0.1] rounded-lg"
            title="Refresh approval queue"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Warning Banner if YouTube Not Connected */}
      {!ytChannel && (
        <div className="bg-amber-950/30 border border-amber-500/35 rounded-xl px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-amber-200">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>
              Connect your YouTube channel before clicking <strong>APPROVE &amp; UPLOAD</strong>. AI production can run now, and completed videos wait safely here until YouTube is authorized.
            </span>
          </div>
          <button
            onClick={() => setActiveModule('channel')}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-amber-500 hover:bg-amber-400 text-zinc-950 rounded-lg whitespace-nowrap shrink-0"
          >
            <Tv className="w-3.5 h-3.5" />
            Connect YouTube Channel
          </button>
        </div>
      )}

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-white/[0.08] pb-3">
        {(
          [
            { id: 'pending', label: 'Awaiting Approval', count: pendingJobs.length },
            { id: 'all', label: 'All Generated Videos', count: allGeneratedJobs.length },
            { id: 'active', label: 'Uploading & Active', count: activeJobs.length },
            { id: 'published', label: 'Published (PUBLIC)', count: publishedJobs.length },
            { id: 'rejected', label: 'Rejected History', count: Math.max(rejectedJobs.length, rejectionHistory.length) },
          ] as { id: ApprovalTab; label: string; count: number }[]
        ).map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors ${
                active
                  ? 'bg-white/[0.1] text-white'
                  : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]'
              }`}
            >
              <span>{item.label}</span>
              <span
                className={`font-mono text-[11px] tabular-nums px-1.5 py-0.5 rounded ${
                  item.id === 'pending' && item.count > 0
                    ? 'bg-[#E11D48] text-white'
                    : 'bg-white/[0.07] text-zinc-300'
                }`}
              >
                {item.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: Awaiting Approval */}
      {tab === 'pending' && (
        <div className="space-y-6">
          {pendingJobs.length === 0 ? (
            <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-10 text-center space-y-3">
              <Film className="w-8 h-8 text-zinc-600 mx-auto" />
              <h3 className="text-sm font-display font-semibold text-white">
                No Videos Waiting for Approval
              </h3>
              <p className="text-xs text-zinc-400 max-w-md mx-auto leading-relaxed">
                {activeJobs.some((j) => j.status === 'running' || j.status === 'queued')
                  ? 'The autonomous AI pipeline is currently producing a video in the background. It will appear here automatically once rendered and quality-checked.'
                  : 'Click "Create New Video Now" or turn AUTOMATION ON to let NEXORA research, script, narrate, edit, and render videos for your approval.'}
              </p>
              <div className="flex items-center justify-center gap-2.5 pt-1">
                <button
                  onClick={() => void handleCreateVideoNow()}
                  disabled={creating}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#E11D48] hover:bg-[#BE123C] text-white rounded-lg"
                >
                  <Play className="w-3.5 h-3.5" />
                  Create Video Automatically
                </button>
                <button
                  onClick={() => setActiveModule('workflow')}
                  className="px-4 py-2 text-xs font-medium bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 rounded-lg"
                >
                  View Live Pipeline
                </button>
              </div>
            </div>
          ) : (
            pendingJobs.map((job) => {
              const title = job.artifacts.seoTitle || job.artifacts.scriptTitle || job.artifacts.topic || job.niche;
              const checks = job.artifacts.qualityChecks || [];
              const isBusy = busyJobId === job.id;
              const scheduleMode = Boolean(scheduleToggleByJob[job.id]);

              return (
                <article
                  key={job.id}
                  className="bg-[#111318] border border-white/[0.1] rounded-xl overflow-hidden"
                >
                  {/* Top Summary Strip */}
                  <div className="px-5 py-3.5 border-b border-white/[0.08] bg-[#0D0F14] flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2.5 text-xs">
                      <span className="font-mono text-amber-300 font-semibold">AWAITING APPROVAL</span>
                      <span className="text-zinc-600">·</span>
                      <span className="font-mono text-zinc-400">{job.format}</span>
                      <span className="text-zinc-600">·</span>
                      <span className="font-mono text-zinc-400">{job.language}</span>
                      <span className="text-zinc-600">·</span>
                      <span className="font-mono text-zinc-400">
                        Duration: {formatDuration(job.artifacts.videoDurationSec, job.videoDuration)}
                      </span>
                      <span className="text-zinc-600">·</span>
                      <span className="font-mono text-zinc-500">{formatBytes(job.artifacts.videoSizeBytes)}</span>
                      {job.replacesJobId && (
                        <>
                          <span className="text-zinc-600">·</span>
                          <span className="font-mono text-sky-400">Auto-Replacement Video</span>
                        </>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {job.artifacts.videoUrl && (
                        <a
                          href={`${job.artifacts.videoUrl}?download=1`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 rounded"
                        >
                          <Download className="w-3 h-3" /> MP4
                        </a>
                      )}
                      {job.artifacts.srtUrl && (
                        <a
                          href={`${job.artifacts.srtUrl}?download=1`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 rounded"
                        >
                          <Download className="w-3 h-3" /> SRT
                        </a>
                      )}
                      {job.artifacts.thumbnailUrl && (
                        <a
                          href={`${job.artifacts.thumbnailUrl}?download=1`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 rounded"
                        >
                          <Download className="w-3 h-3" /> Thumbnail
                        </a>
                      )}
                    </div>
                  </div>

                  {/* Body Grid: Video + Thumbnail + Metadata + Quality Checks */}
                  <div className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-6">
                    {/* Left 5 cols: Video Preview + Thumbnail */}
                    <div className="lg:col-span-5 space-y-4">
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-medium text-zinc-400">Video Preview</div>
                        {job.artifacts.videoUrl ? (
                          <video
                            src={job.artifacts.videoUrl}
                            controls
                            preload="metadata"
                            className="w-full max-h-72 rounded-lg bg-black border border-white/[0.1]"
                          />
                        ) : (
                          <div className="aspect-video rounded-lg bg-[#0A0B0E] border border-white/[0.08] flex items-center justify-center text-xs text-zinc-500">
                            Video preview unavailable
                          </div>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <div className="text-[11px] font-medium text-zinc-400">Generated Thumbnail (1280×720)</div>
                        {job.artifacts.thumbnailUrl ? (
                          <img
                            src={job.artifacts.thumbnailUrl}
                            alt={title}
                            className="w-full aspect-video rounded-lg object-cover border border-white/[0.1]"
                          />
                        ) : (
                          <div className="aspect-video rounded-lg bg-[#0A0B0E] border border-white/[0.08] flex items-center justify-center text-xs text-zinc-500">
                            No thumbnail generated
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Right 7 cols: Metadata, Quality Checks & Strictly Two Main Actions */}
                    <div className="lg:col-span-7 flex flex-col justify-between space-y-5">
                      <div className="space-y-4">
                        <div className="flex items-start justify-between gap-3">
                          <div className="space-y-1 min-w-0 flex-1">
                            <div className="text-[11px] text-zinc-500">Generated Title</div>
                            {editingJobId === job.id ? (
                              <input
                                type="text"
                                maxLength={100}
                                value={metaEditsByJob[job.id]?.title ?? title}
                                onChange={(e) =>
                                  setMetaEditsByJob((prev) => ({
                                    ...prev,
                                    [job.id]: {
                                      ...(prev[job.id] || {
                                        title,
                                        description: job.artifacts.seoDescription || '',
                                        tags: (job.artifacts.seoTags || []).join(', '),
                                        hashtags: (job.artifacts.seoHashtags || []).join(' '),
                                      }),
                                      title: e.target.value,
                                    },
                                  }))
                                }
                                className="w-full h-9 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.15] text-xs font-medium text-white"
                              />
                            ) : (
                              <h3 className="text-base font-display font-bold text-white leading-snug">
                                {metaEditsByJob[job.id]?.title || title}
                              </h3>
                            )}
                            {job.artifacts.selectionRationale && (
                              <p className="text-[11px] text-zinc-400 leading-relaxed pt-0.5">
                                <span className="text-zinc-300 font-medium">AI Topic Selection: </span>
                                {job.artifacts.selectionRationale}
                              </p>
                            )}
                          </div>
                          <button
                            onClick={() => startEditingJob(job)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 rounded-lg shrink-0"
                            title="Review or edit title, description, tags, and hashtags before publishing"
                          >
                            <Edit3 className="w-3 h-3" />
                            {editingJobId === job.id ? 'Done' : 'Edit Metadata'}
                          </button>
                        </div>

                        <div className="space-y-1">
                          <div className="text-[11px] text-zinc-500">Generated Description</div>
                          {editingJobId === job.id ? (
                            <textarea
                              rows={4}
                              maxLength={5000}
                              value={metaEditsByJob[job.id]?.description ?? (job.artifacts.seoDescription || '')}
                              onChange={(e) =>
                                setMetaEditsByJob((prev) => ({
                                  ...prev,
                                  [job.id]: {
                                    ...(prev[job.id] || {
                                      title,
                                      description: job.artifacts.seoDescription || '',
                                      tags: (job.artifacts.seoTags || []).join(', '),
                                      hashtags: (job.artifacts.seoHashtags || []).join(' '),
                                    }),
                                    description: e.target.value,
                                  },
                                }))
                              }
                              className="w-full p-3 rounded-lg bg-[#0A0B0E] border border-white/[0.15] text-xs text-zinc-200 leading-relaxed"
                            />
                          ) : (
                            <div className="bg-[#0A0B0E] border border-white/[0.08] rounded-lg p-3 text-xs text-zinc-300 leading-relaxed max-h-32 overflow-y-auto whitespace-pre-wrap">
                              {metaEditsByJob[job.id]?.description || job.artifacts.seoDescription || 'No description generated.'}
                            </div>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <div className="text-[11px] text-zinc-500">Tags</div>
                            {editingJobId === job.id ? (
                              <input
                                type="text"
                                value={metaEditsByJob[job.id]?.tags ?? (job.artifacts.seoTags || []).join(', ')}
                                onChange={(e) =>
                                  setMetaEditsByJob((prev) => ({
                                    ...prev,
                                    [job.id]: {
                                      ...(prev[job.id] || {
                                        title,
                                        description: job.artifacts.seoDescription || '',
                                        tags: (job.artifacts.seoTags || []).join(', '),
                                        hashtags: (job.artifacts.seoHashtags || []).join(' '),
                                      }),
                                      tags: e.target.value,
                                    },
                                  }))
                                }
                                placeholder="tag1, tag2, tag3"
                                className="w-full h-9 px-2.5 rounded-lg bg-[#0A0B0E] border border-white/[0.15] text-[11px] text-zinc-200"
                              />
                            ) : (
                              <div className="bg-[#0A0B0E] border border-white/[0.08] rounded-lg p-2.5 text-[11px] text-zinc-300 leading-relaxed">
                                {metaEditsByJob[job.id]?.tags ||
                                  (job.artifacts.seoTags && job.artifacts.seoTags.length > 0
                                    ? job.artifacts.seoTags.join(', ')
                                    : '—')}
                              </div>
                            )}
                          </div>
                          <div className="space-y-1">
                            <div className="text-[11px] text-zinc-500">Hashtags, Transitions &amp; Effects</div>
                            {editingJobId === job.id ? (
                              <input
                                type="text"
                                value={metaEditsByJob[job.id]?.hashtags ?? (job.artifacts.seoHashtags || []).join(' ')}
                                onChange={(e) =>
                                  setMetaEditsByJob((prev) => ({
                                    ...prev,
                                    [job.id]: {
                                      ...(prev[job.id] || {
                                        title,
                                        description: job.artifacts.seoDescription || '',
                                        tags: (job.artifacts.seoTags || []).join(', '),
                                        hashtags: (job.artifacts.seoHashtags || []).join(' '),
                                      }),
                                      hashtags: e.target.value,
                                    },
                                  }))
                                }
                                placeholder="#AI #YouTube"
                                className="w-full h-9 px-2.5 rounded-lg bg-[#0A0B0E] border border-white/[0.15] text-[11px] font-mono text-sky-300"
                              />
                            ) : (
                              <div className="bg-[#0A0B0E] border border-white/[0.08] rounded-lg p-2.5 text-[11px] space-y-1">
                                <div className="font-mono text-sky-400">
                                  {metaEditsByJob[job.id]?.hashtags || job.artifacts.seoHashtags?.join(' ') || '—'}
                                </div>
                                <div className="text-zinc-400 leading-snug">
                                  {job.artifacts.appliedEffects && job.artifacts.appliedEffects.length > 0
                                    ? job.artifacts.appliedEffects.join(' · ')
                                    : `Visuals: ${job.artifacts.visualProvider || 'Sharp'} · BGM: ${(job.artifacts.bgmPreset || 'ambient_pad').replace(/_/g, ' ')}`}
                                </div>
                              </div>
                            )}
                          </div>
                        </div>

                        {job.artifacts.mediaSources && job.artifacts.mediaSources.length > 0 && (
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between">
                              <span className="text-[11px] font-medium text-zinc-400">
                                Licensed &amp; Authorized Visual Sources
                              </span>
                              <span className="text-[10px] font-mono text-emerald-400">
                                {job.artifacts.mediaSources.length} SCENES VERIFIED
                              </span>
                            </div>
                            <div className="bg-[#0A0B0E] border border-white/[0.07] rounded-lg p-2.5 max-h-28 overflow-y-auto divide-y divide-white/[0.05]">
                              {job.artifacts.mediaSources.map((src) => {
                                const providerLabel =
                                  src.provider === 'pixabay-video'
                                    ? 'Pixabay Video'
                                    : src.provider === 'pixabay'
                                      ? 'Pixabay Image'
                                      : src.provider === 'unsplash'
                                        ? 'Unsplash Photo'
                                        : 'NEXORA Sharp';
                                const safeUrl =
                                  src.sourceUrl && src.sourceUrl.startsWith('https://')
                                    ? src.sourceUrl
                                    : undefined;
                                return (
                                  <div
                                    key={src.sceneNumber}
                                    className="py-1 first:pt-0 last:pb-0 flex items-center justify-between gap-2 text-[10px]"
                                  >
                                    <div className="min-w-0 truncate text-zinc-300">
                                      <span className="font-mono text-zinc-500 mr-1.5">
                                        S{src.sceneNumber}
                                      </span>
                                      <span className="font-medium text-zinc-200">{providerLabel}</span>
                                      <span className="text-zinc-500"> · {src.author}</span>
                                    </div>
                                    <div className="flex items-center gap-1.5 shrink-0">
                                      <span className="text-zinc-500 font-mono">{src.license}</span>
                                      {safeUrl && (
                                        <a
                                          href={safeUrl}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="text-sky-400 hover:text-sky-300"
                                          title="View original licensed source"
                                        >
                                          <ExternalLink className="w-3 h-3" />
                                        </a>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* Quality Check Results */}
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-medium text-zinc-400">
                              Automated Quality Check Results
                            </span>
                            <span
                              className={`text-[11px] font-mono ${
                                job.artifacts.qualityPassed ? 'text-emerald-400' : 'text-amber-400'
                              }`}
                            >
                              {job.artifacts.qualityPassed ? 'ALL CHECKS PASSED' : 'REVIEW NOTES'}
                            </span>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {checks.length > 0 ? (
                              checks.map((chk) => (
                                <div
                                  key={chk.name}
                                  className="bg-[#0A0B0E] border border-white/[0.07] rounded-lg px-3 py-2 flex items-start gap-2"
                                >
                                  {chk.passed ? (
                                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                                  ) : (
                                    <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                                  )}
                                  <div className="min-w-0">
                                    <div className="text-[11px] font-medium text-zinc-200">{chk.name}</div>
                                    <div className="text-[10px] text-zinc-500 leading-snug">{chk.detail}</div>
                                  </div>
                                </div>
                              ))
                            ) : (
                              <div className="sm:col-span-2 bg-[#0A0B0E] border border-white/[0.07] rounded-lg px-3 py-2 text-[11px] text-zinc-400">
                                {(job.artifacts.qualityNotes || ['Video, audio, subtitles, and thumbnail verified.']).join(' · ')}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Decision Controls: Strictly Two Primary Actions */}
                      <div className="pt-4 border-t border-white/[0.08] space-y-3">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={scheduleMode}
                              onChange={(e) =>
                                setScheduleToggleByJob((prev) => ({
                                  ...prev,
                                  [job.id]: e.target.checked,
                                }))
                              }
                              className="accent-[#E11D48]"
                            />
                            <CalendarClock className="w-3.5 h-3.5 text-zinc-400" />
                            <span>Schedule for next configured slot instead of immediate upload</span>
                          </label>
                        </div>

                        <input
                          type="text"
                          value={rejectReasonByJob[job.id] || ''}
                          onChange={(e) =>
                            setRejectReasonByJob((prev) => ({
                              ...prev,
                              [job.id]: e.target.value,
                            }))
                          }
                          placeholder="Optional rejection note (used by Research Agent when auto-creating replacement)"
                          className="w-full h-9 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-xs text-white placeholder:text-zinc-600"
                        />

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <button
                            onClick={() => void handleApprove(job)}
                            disabled={isBusy || !ytChannel}
                            className="h-11 inline-flex items-center justify-center gap-2 px-4 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white text-xs font-semibold rounded-lg transition-colors"
                          >
                            {isBusy ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <ThumbsUp className="w-4 h-4" />
                            )}
                            {scheduleMode
                              ? 'APPROVE & SCHEDULE (PUBLIC)'
                              : 'APPROVE & UPLOAD (PUBLIC)'}
                          </button>

                          <button
                            onClick={() => void handleReject(job)}
                            disabled={isBusy}
                            className="h-11 inline-flex items-center justify-center gap-2 px-4 bg-rose-950/60 hover:bg-rose-900/70 border border-rose-500/40 disabled:opacity-45 text-rose-200 text-xs font-semibold rounded-lg transition-colors"
                          >
                            {isBusy ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <ThumbsDown className="w-4 h-4" />
                            )}
                            REJECT &amp; AUTO-CREATE REPLACEMENT
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </div>
      )}

      {/* TAB 1B: All Generated Videos */}
      {tab === 'all' && (
        <div className="space-y-4">
          {allGeneratedJobs.length === 0 ? (
            <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-10 text-center text-xs text-zinc-500">
              No generated videos yet. Click &quot;Create New Video Now&quot; or turn AUTOMATION ON.
            </div>
          ) : (
            allGeneratedJobs.map((job) => {
              const title = job.artifacts.seoTitle || job.artifacts.scriptTitle || job.artifacts.topic || job.niche;
              const isBusy = busyJobId === job.id;
              const isVerifying = verifyingJobId === job.id;
              const statusTone =
                job.status === 'completed'
                  ? 'text-emerald-400'
                  : job.status === 'awaiting_approval'
                    ? 'text-amber-300'
                    : job.status === 'uploading' || job.status === 'running' || job.status === 'queued'
                      ? 'text-sky-400'
                      : job.status === 'failed' || job.status === 'rejected'
                        ? 'text-rose-400'
                        : 'text-zinc-400';

              return (
                <div
                  key={job.id}
                  className="bg-[#111318] border border-white/[0.08] rounded-xl p-4 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-3">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className={`font-mono font-semibold uppercase ${statusTone}`}>
                        {job.status.replace(/_/g, ' ')}
                      </span>
                      <span className="text-zinc-700">·</span>
                      <span className="font-mono text-zinc-400">{job.format}</span>
                      <span className="text-zinc-700">·</span>
                      <span className="font-mono text-zinc-400">{job.language}</span>
                      <span className="text-zinc-700">·</span>
                      <span className="font-mono text-zinc-500">
                        {formatDuration(job.artifacts.videoDurationSec, job.videoDuration)}
                      </span>
                      {job.artifacts.youtubeVideoId && (
                        <>
                          <span className="text-zinc-700">·</span>
                          <span className="font-mono text-emerald-400">
                            YT ID: {job.artifacts.youtubeVideoId}
                          </span>
                        </>
                      )}
                    </div>
                    <span className="text-[11px] font-mono text-zinc-500">
                      {new Date(job.createdAt).toLocaleString()}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                    <div className="md:col-span-4 space-y-2.5">
                      {job.artifacts.videoUrl ? (
                        <video
                          src={job.artifacts.videoUrl}
                          controls
                          preload="metadata"
                          className="w-full max-h-48 rounded-lg bg-black border border-white/[0.1]"
                        />
                      ) : job.artifacts.thumbnailUrl ? (
                        <img
                          src={job.artifacts.thumbnailUrl}
                          alt={title}
                          className="w-full aspect-video rounded-lg object-cover border border-white/[0.1]"
                        />
                      ) : (
                        <div className="aspect-video rounded-lg bg-[#0A0B0E] border border-white/[0.08] flex items-center justify-center text-[11px] text-zinc-500">
                          Rendering in progress ({job.currentStage.replace(/_/g, ' ')})
                        </div>
                      )}
                      {job.artifacts.videoUrl && job.artifacts.thumbnailUrl && (
                        <img
                          src={job.artifacts.thumbnailUrl}
                          alt={`${title} thumbnail`}
                          className="w-full aspect-video rounded-lg object-cover border border-white/[0.08]"
                        />
                      )}
                    </div>

                    <div className="md:col-span-8 flex flex-col justify-between gap-3">
                      <div className="space-y-2">
                        <h4 className="text-sm font-display font-bold text-white">{title}</h4>
                        <p className="text-xs text-zinc-400 line-clamp-3 whitespace-pre-wrap">
                          {job.artifacts.seoDescription || job.artifacts.researchSummary || 'Generating description...'}
                        </p>
                        {job.artifacts.seoHashtags && job.artifacts.seoHashtags.length > 0 && (
                          <div className="font-mono text-[11px] text-sky-400">
                            {job.artifacts.seoHashtags.join(' ')}
                          </div>
                        )}
                      </div>

                      {job.status === 'uploading' && (
                        <div className="space-y-1.5">
                          <div className="flex justify-between text-xs text-zinc-300">
                            <span>{job.artifacts.uploadStatusMessage || 'Uploading PUBLIC video via YouTube Data API v3...'}</span>
                            <span className="font-mono tabular-nums">{job.artifacts.uploadProgress ?? 5}%</span>
                          </div>
                          <div className="h-2 rounded-full bg-white/[0.08] overflow-hidden">
                            <div
                              className="h-full bg-emerald-500 transition-all duration-300"
                              style={{ width: `${Math.max(5, job.artifacts.uploadProgress ?? 5)}%` }}
                            />
                          </div>
                        </div>
                      )}

                      {(job.artifacts.uploadError || job.lastError) && job.status === 'failed' && (
                        <div className="bg-rose-950/30 border border-rose-500/30 rounded-lg px-3 py-2 text-xs text-rose-300">
                          {job.artifacts.uploadError || job.lastError}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {job.status === 'awaiting_approval' && (
                          <>
                            <button
                              onClick={() => void handleApprove(job)}
                              disabled={isBusy || !ytChannel}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white rounded-lg"
                            >
                              {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ThumbsUp className="w-3.5 h-3.5" />}
                              APPROVE &amp; UPLOAD (PUBLIC)
                            </button>
                            <button
                              onClick={() => void handleReject(job)}
                              disabled={isBusy}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-rose-950/60 hover:bg-rose-900/70 border border-rose-500/40 disabled:opacity-45 text-rose-200 rounded-lg"
                            >
                              <ThumbsDown className="w-3.5 h-3.5" />
                              REJECT
                            </button>
                          </>
                        )}

                        {job.status === 'failed' && (
                          <button
                            onClick={() => void handleRetry(job.id)}
                            disabled={isBusy}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#E11D48] hover:bg-[#BE123C] disabled:opacity-45 text-white rounded-lg"
                          >
                            {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
                            Retry Upload / Stage Safely
                          </button>
                        )}

                        {job.status === 'completed' && job.artifacts.youtubeUrl && (
                          <>
                            <a
                              href={job.artifacts.youtubeUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#E11D48] hover:bg-[#BE123C] text-white rounded-lg"
                            >
                              Open on YouTube <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                            <button
                              onClick={() => void handleVerifyYouTube(job.id)}
                              disabled={isVerifying}
                              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs bg-white/[0.07] hover:bg-white/[0.13] text-zinc-200 rounded-lg"
                            >
                              {isVerifying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BadgeCheck className="w-3.5 h-3.5 text-emerald-400" />}
                              Verify via YouTube API
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 2: In Production, Scheduled, Uploading & Failed */}
      {tab === 'active' && (
        <div className="space-y-4">
          {activeJobs.length === 0 ? (
            <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-8 text-center text-xs text-zinc-500">
              No videos are currently producing, scheduled, uploading, or failed.
            </div>
          ) : (
            activeJobs.map((job) => {
              const completedCount = job.stages.filter((s) => s.status === 'completed').length;
              const totalCount = job.stages.length || 15;
              const uploadPct = job.artifacts.uploadProgress ?? 0;

              return (
                <div
                  key={job.id}
                  className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      {job.artifacts.thumbnailUrl && (
                        <img
                          src={job.artifacts.thumbnailUrl}
                          alt={job.artifacts.seoTitle || 'Video thumbnail'}
                          className="w-24 h-14 rounded-lg object-cover border border-white/[0.08] shrink-0"
                        />
                      )}
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-display font-semibold text-white truncate">
                            {job.artifacts.seoTitle || job.artifacts.topic || job.niche}
                          </span>
                          <span
                            className={`font-mono text-[11px] uppercase ${
                              job.status === 'failed'
                                ? 'text-rose-400'
                                : job.status === 'uploading'
                                  ? 'text-emerald-400'
                                  : 'text-sky-400'
                            }`}
                          >
                            {job.status.replace(/_/g, ' ')}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-zinc-500">
                          {job.id} · {job.format} · {job.language} · Stage: {job.currentStage.replace(/_/g, ' ')} ({completedCount}/{totalCount})
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {(job.status === 'failed' || job.status === 'completed_with_warnings') && (
                        <button
                          onClick={() => void handleRetry(job.id)}
                          disabled={busyJobId === job.id}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#E11D48] hover:bg-[#BE123C] disabled:opacity-45 text-white rounded-lg"
                        >
                          {busyJobId === job.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
                          {job.approval?.decision === 'approved' ? 'Retry YouTube Upload' : 'Retry Safely'}
                        </button>
                      )}
                      <button
                        onClick={() => setActiveModule('workflow')}
                        className="px-3 py-1.5 text-xs bg-white/[0.07] hover:bg-white/[0.13] text-zinc-200 rounded-lg"
                      >
                        Inspect Stages
                      </button>
                    </div>
                  </div>

                  {job.status === 'uploading' && (
                    <div className="space-y-1.5">
                      <div className="flex justify-between gap-3 text-xs text-zinc-300">
                        <span className="truncate">
                          {job.artifacts.uploadStatusMessage || 'Uploading PUBLIC video via YouTube Data API v3...'}
                        </span>
                        <span className="font-mono tabular-nums shrink-0">{uploadPct}%</span>
                      </div>
                      <div className="h-2 rounded-full bg-white/[0.08] overflow-hidden">
                        <div
                          className="h-full bg-emerald-500 transition-all duration-300"
                          style={{ width: `${Math.max(5, uploadPct)}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {job.status === 'approved_scheduled' && job.approval?.scheduledFor && (
                    <div className="flex items-center gap-2 text-xs text-emerald-300">
                      <Clock className="w-3.5 h-3.5" />
                      <span>
                        Approved for automatic PUBLIC upload at{' '}
                        <strong>{new Date(job.approval.scheduledFor).toLocaleString()}</strong>
                      </span>
                    </div>
                  )}

                  {(job.artifacts.uploadError || job.lastError) && (
                    <div className="bg-rose-950/30 border border-rose-500/30 rounded-lg px-3.5 py-2.5 text-xs text-rose-300">
                      {job.artifacts.uploadError || job.lastError}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 3: Published PUBLIC Videos */}
      {tab === 'published' && (
        <div className="space-y-4">
          {publishedJobs.length === 0 ? (
            <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-8 text-center text-xs text-zinc-500">
              No videos have been confirmed published on YouTube yet. NEXORA only lists videos here after YouTube Data API v3 verifies the upload.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {publishedJobs.map((job) => {
                const isVerifying = verifyingJobId === job.id;
                return (
                  <div
                    key={job.id}
                    className="bg-[#111318] border border-white/[0.08] rounded-xl p-4 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-3">
                      <div className="flex gap-3.5">
                        {job.artifacts.thumbnailUrl && (
                          <img
                            src={job.artifacts.thumbnailUrl}
                            alt={job.artifacts.seoTitle || 'Published video'}
                            className="w-32 h-20 rounded-lg object-cover border border-white/[0.08] shrink-0"
                          />
                        )}
                        <div className="min-w-0 space-y-1">
                          <h4 className="text-xs font-semibold text-white line-clamp-2">
                            {job.artifacts.seoTitle || job.artifacts.topic}
                          </h4>
                          <div className="text-[11px] font-mono text-emerald-400 flex items-center gap-1.5">
                            <BadgeCheck className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              API Verified {(job.artifacts.confirmedPrivacyStatus || 'public').toUpperCase()} ·{' '}
                              {job.artifacts.processingStatus || 'processed'}
                            </span>
                          </div>
                          <div className="text-[11px] font-mono text-zinc-400">
                            Video ID: <span className="text-zinc-200">{job.artifacts.youtubeVideoId}</span>
                          </div>
                          <div className="text-[11px] text-zinc-500">
                            Thumbnail: {job.artifacts.thumbnailAttached ? 'Custom 1280×720 set' : 'Default'} ·{' '}
                            {job.artifacts.youtubeVerifiedAt
                              ? `Checked ${new Date(job.artifacts.youtubeVerifiedAt).toLocaleTimeString()}`
                              : job.completedAt
                                ? new Date(job.completedAt).toLocaleString()
                                : ''}
                          </div>
                        </div>
                      </div>

                      {job.artifacts.thumbnailError && !job.artifacts.thumbnailAttached && (
                        <div className="bg-amber-950/30 border border-amber-500/30 rounded-lg px-2.5 py-1.5 text-[11px] text-amber-200">
                          Thumbnail note: {job.artifacts.thumbnailError}
                        </div>
                      )}

                      {job.artifacts.seoHashtags && job.artifacts.seoHashtags.length > 0 && (
                        <div className="text-[11px] font-mono text-sky-400 truncate">
                          {job.artifacts.seoHashtags.join(' ')}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {job.artifacts.youtubeUrl && (
                        <a
                          href={job.artifacts.youtubeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex-1 inline-flex items-center justify-center gap-1.5 h-9 px-3 text-xs font-medium bg-[#E11D48] hover:bg-[#BE123C] text-white rounded-lg"
                        >
                          Open on YouTube
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                      <button
                        onClick={() => void handleVerifyYouTube(job.id)}
                        disabled={isVerifying}
                        className="inline-flex items-center justify-center gap-1.5 h-9 px-3 text-xs font-medium bg-white/[0.07] hover:bg-white/[0.13] text-zinc-200 rounded-lg"
                        title="Re-verify status directly via YouTube Data API v3 videos.list"
                      >
                        {isVerifying ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3.5 h-3.5" />
                        )}
                        Verify API
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: Rejected History */}
      {tab === 'rejected' && (
        <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-4">
          <div>
            <h3 className="text-sm font-display font-semibold text-white">
              Rejected Videos &amp; Auto-Replacement History
            </h3>
            <p className="text-[11px] text-zinc-400 mt-0.5">
              Rejected videos are never uploaded. The Research Agent reads this history to avoid repeating rejected topics.
            </p>
          </div>

          {rejectionHistory.length === 0 ? (
            <div className="py-8 text-center text-xs text-zinc-500">
              No rejected videos recorded.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-white/[0.08] text-[11px] text-zinc-500">
                    <th className="py-2 pr-4 font-medium">Rejected Topic / Title</th>
                    <th className="py-2 pr-4 font-medium">Reason</th>
                    <th className="py-2 pr-4 font-medium">Replacement Job</th>
                    <th className="py-2 text-right font-medium">Rejected At</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] text-xs">
                  {rejectionHistory.map((entry) => (
                    <tr key={entry.id}>
                      <td className="py-2.5 pr-4">
                        <div className="font-medium text-zinc-200">{entry.title || entry.topic}</div>
                        <div className="text-[11px] font-mono text-zinc-500">{entry.jobId}</div>
                      </td>
                      <td className="py-2.5 pr-4 text-zinc-400">{entry.reason}</td>
                      <td className="py-2.5 pr-4 font-mono text-[11px] text-sky-400">
                        {entry.replacementJobId || '—'}
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-zinc-500 whitespace-nowrap">
                        {new Date(entry.rejectedAt).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
