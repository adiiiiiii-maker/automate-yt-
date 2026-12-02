import React, { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowUpRight,
  Cpu,
  FileText,
  Film,
  Mic,
  Play,
  Power,
  Search,
  ShieldCheck,
  Tv,
  UploadCloud,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext';
import { apiFetchYouTubeAnalytics } from '../../lib/apiClient';
import { YouTubeAnalyticsResponse } from '../../types/studio';

function formatCompactNumber(val: number): string {
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
  if (val >= 1_000) return `${(val / 1_000).toFixed(1)}K`;
  return val.toLocaleString();
}

function formatTimestamp(ts: unknown): string {
  const ms = (ts as { toMillis?: () => number })?.toMillis?.();
  if (!ms) return 'Just now';
  return new Date(ms).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function DashboardView() {
  const {
    user,
    loginWithGoogle,
    setActiveModule,
    ytChannel,
    ytVideos,
    ytSessionToken,
    projects,
    publishingHistory,
    activityLogs,
    settings,
    autoConfig,
    autoJobs,
    pendingApprovalCount,
    todayUsage,
    toggleMasterAutomation,
    triggerAutonomousJob,
  } = useStudio();

  const [analytics, setAnalytics] = useState<YouTubeAnalyticsResponse | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [launchingCycle, setLaunchingCycle] = useState(false);

  useEffect(() => {
    let active = true;
    if (!ytChannel) {
      setAnalytics(null);
      return;
    }
    setAnalyticsLoading(true);
    apiFetchYouTubeAnalytics(ytSessionToken, 28)
      .then((res) => {
        if (active) setAnalytics(res);
      })
      .catch(() => {
        if (active) setAnalytics(null);
      })
      .finally(() => {
        if (active) setAnalyticsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [ytChannel, ytSessionToken]);

  const scheduledVideosCount =
    ytVideos.filter((v) => Boolean(v.publishAt)).length +
    publishingHistory.filter((p) => p.status === 'scheduled').length;

  const watchTimeHours =
    analytics?.available && analytics.totals.watchTimeMinutes > 0
      ? (analytics.totals.watchTimeMinutes / 60).toFixed(1)
      : null;

  const studioProductionChartData = [
    { stage: 'Research', count: projects.length + autoJobs.length },
    { stage: 'Scripts', count: projects.filter((p) => Boolean(p.scriptText)).length + autoJobs.filter((j) => Boolean(j.artifacts.scriptTitle)).length },
    { stage: 'Voices', count: (settings?.audioGeneratedCount ?? 0) + (todayUsage?.ttsCalls ?? 0) },
    { stage: 'Videos', count: (settings?.videosRenderedCount ?? 0) + (todayUsage?.videosRendered ?? 0) },
    { stage: 'Published', count: publishingHistory.filter((p) => p.status === 'published' || p.status === 'scheduled').length + (todayUsage?.uploads ?? 0) },
  ];

  const runningJob = autoJobs.find((j) => j.status === 'running' || j.status === 'queued' || j.status === 'retrying');
  const completedStages = runningJob
    ? runningJob.stages.filter((s) => s.status === 'completed').length
    : 0;

  return (
    <div className="space-y-8">
      {/* Top Hero Row */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-white/[0.08] pb-6">
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-zinc-400">
            {ytChannel
              ? `${ytChannel.title} · Connected via YouTube Data API v3`
              : 'Autonomous YouTube Operating System · Sign in to restore channel & background worker'}
          </p>
          <h2 className="text-2xl sm:text-3xl font-display font-bold tracking-tight text-white">
            Autonomous Command Center
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {!user ? (
            <button
              onClick={() => void loginWithGoogle()}
              className="px-4 py-2 text-xs font-medium bg-[#E11D48] hover:bg-[#BE123C] text-white rounded-lg transition-colors whitespace-nowrap"
            >
              Sign in with Google
            </button>
          ) : (
            <>
              <button
                onClick={() => void toggleMasterAutomation(!(autoConfig?.enabled ?? false))}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                  autoConfig?.enabled
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25'
                    : 'bg-[#161922] border-white/[0.1] text-zinc-200 hover:bg-[#1E222E]'
                }`}
              >
                <Power className="w-3.5 h-3.5" />
                {autoConfig?.enabled ? 'Automation ON' : 'Automation OFF'}
              </button>
              <button
                disabled={launchingCycle}
                onClick={async () => {
                  setLaunchingCycle(true);
                  try {
                    await triggerAutonomousJob();
                    setActiveModule('workflow');
                  } finally {
                    setLaunchingCycle(false);
                  }
                }}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[#E11D48] hover:bg-[#BE123C] disabled:opacity-50 text-white rounded-lg transition-colors whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                {launchingCycle ? 'Starting...' : 'Trigger Autonomous Cycle'}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Pending Video Approval Alert Banner */}
      {user && pendingApprovalCount > 0 && (
        <section className="bg-amber-950/30 border border-amber-500/35 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <ShieldCheck className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="text-xs font-display font-semibold text-white">
                {pendingApprovalCount} AI-Produced Video{pendingApprovalCount > 1 ? 's' : ''} Waiting for Your Approval
              </div>
              <p className="text-[11px] text-amber-200/80">
                Review the video preview, thumbnail, metadata, and quality checks, then choose APPROVE &amp; UPLOAD (PUBLIC) or REJECT for automatic replacement.
              </p>
            </div>
          </div>
          <button
            onClick={() => setActiveModule('approval')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg whitespace-nowrap shrink-0"
          >
            Open Approval Dashboard <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </section>
      )}

      {/* Autonomous Engine Live Status Strip */}
      {user && (
        <section className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <Cpu className="w-5 h-5 text-[#E11D48] shrink-0 mt-0.5" />
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2.5 text-xs">
                <span className="font-display font-semibold text-white">
                  {runningJob
                    ? `Active Pipeline: ${runningJob.currentStage.replace(/_/g, ' ')} (${completedStages}/${runningJob.stages.length || 15})`
                    : autoConfig?.enabled
                    ? 'Autonomous Engine Armed & Scheduled'
                    : 'Autonomous Scheduler Paused'}
                </span>
                <span className="font-mono text-[11px] text-zinc-400">
                  {autoConfig?.preferredNiche || 'Technology & AI Productivity'} · {autoConfig?.preferredLanguage || 'English'}
                </span>
              </div>
              <p className="text-[11px] text-zinc-400">
                {runningJob
                  ? `Processing "${runningJob.artifacts.topic || runningJob.niche}" (${runningJob.format}).`
                  : autoConfig?.enabled && autoConfig.nextScheduledRunAt
                  ? `Next scheduled creation cycle: ${new Date(autoConfig.nextScheduledRunAt).toLocaleString()} · Public Publishing: ${autoConfig.autoPublicPublish ? 'ON (after approval)' : 'OFF'} · Daily usage: ${todayUsage?.geminiCalls ?? 0}/${autoConfig.dailyMaxGeminiCalls} AI calls.`
                  : 'Activate Automation ON to create videos automatically into your Approval Dashboard, or click Trigger Autonomous Cycle for an immediate run.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => setActiveModule('approval')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-white/[0.07] hover:bg-white/[0.13] text-white rounded-lg transition-colors whitespace-nowrap"
            >
              Approval Queue ({pendingApprovalCount})
            </button>
            <button
              onClick={() => setActiveModule('workflow')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-white/[0.07] hover:bg-white/[0.13] text-white rounded-lg transition-colors whitespace-nowrap"
            >
              Open Engine <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </section>
      )}

      {/* 5 Channel Metrics Strip (Strictly Real YouTube Data or Honest Unconnected State) */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-4 space-y-2">
          <div className="text-xs text-zinc-400">Total Subscribers</div>
          <div className="text-2xl font-mono font-semibold tabular-nums text-white">
            {ytChannel ? (ytChannel.hiddenSubscriberCount ? 'Hidden' : formatCompactNumber(ytChannel.subscriberCount)) : '—'}
          </div>
          <div className="text-[11px] text-zinc-500">
            {ytChannel ? 'Live YouTube Data API' : 'Connect YouTube account'}
          </div>
        </div>

        <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-4 space-y-2">
          <div className="text-xs text-zinc-400">Total Channel Views</div>
          <div className="text-2xl font-mono font-semibold tabular-nums text-white">
            {ytChannel ? formatCompactNumber(ytChannel.viewCount) : '—'}
          </div>
          <div className="text-[11px] text-zinc-500">
            {ytChannel ? 'Lifetime channel views' : 'No simulated figures'}
          </div>
        </div>

        <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-4 space-y-2">
          <div className="text-xs text-zinc-400">Watch Time (28d)</div>
          <div className="text-2xl font-mono font-semibold tabular-nums text-white">
            {analyticsLoading ? '...' : watchTimeHours !== null ? `${watchTimeHours} hrs` : '—'}
          </div>
          <div className="text-[11px] text-zinc-500">
            {analytics?.available ? 'YouTube Analytics API' : ytChannel ? 'Enable Analytics API' : 'Requires YouTube OAuth'}
          </div>
        </div>

        <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-4 space-y-2">
          <div className="text-xs text-zinc-400">Published Videos</div>
          <div className="text-2xl font-mono font-semibold tabular-nums text-white">
            {ytChannel ? ytChannel.videoCount.toLocaleString() : publishingHistory.filter((p) => p.status === 'published').length.toLocaleString()}
          </div>
          <div className="text-[11px] text-zinc-500">
            {ytChannel ? 'Channel uploads count' : 'Tracked in Studio DB'}
          </div>
        </div>

        <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-4 space-y-2">
          <div className="text-xs text-zinc-400">Scheduled Videos</div>
          <div className="text-2xl font-mono font-semibold tabular-nums text-white">
            {scheduledVideosCount.toLocaleString()}
          </div>
          <div className="text-[11px] text-zinc-500">
            Pending release queue
          </div>
        </div>
      </section>

      {/* Main Chart + Recent Autonomous Jobs */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-[#111318] border border-white/[0.08] rounded-xl p-5 flex flex-col justify-between">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-5">
            <div>
              <h3 className="text-sm font-display font-semibold text-white">
                {analytics?.available && analytics.rows.length > 0
                  ? 'Channel Performance — Last 28 Days'
                  : 'Autonomous & Studio Production Output (Real Counts)'}
              </h3>
              <p className="text-xs text-zinc-400 mt-0.5">
                {analytics?.available && analytics.rows.length > 0
                  ? 'Daily views reported directly by YouTube Analytics API'
                  : 'Connect your YouTube channel to replace workspace production counts with live channel view graphs.'}
              </p>
            </div>
            {!ytChannel && (
              <button
                onClick={() => setActiveModule('channel')}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-400 hover:text-rose-300 whitespace-nowrap"
              >
                <Tv className="w-3.5 h-3.5" />
                Connect Channel
              </button>
            )}
          </div>

          <div className="h-64 w-full">
            {analytics?.available && analytics.rows.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={analytics.rows} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                  <defs>
                    <linearGradient id="nexoraViewsGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#E11D48" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#E11D48" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                  <XAxis dataKey="day" stroke="#71717A" fontSize={11} tickLine={false} axisLine={false} />
                  <YAxis stroke="#71717A" fontSize={11} tickLine={false} axisLine={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#151821',
                      border: '1px solid rgba(255,255,255,0.12)',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="views"
                    stroke="#E11D48"
                    strokeWidth={2}
                    fill="url(#nexoraViewsGrad)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={studioProductionChartData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                  <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                  <XAxis dataKey="stage" stroke="#71717A" fontSize={11} tickLine={false} axisLine={false} />
                  <YAxis stroke="#71717A" fontSize={11} allowDecimals={false} tickLine={false} axisLine={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#151821',
                      border: '1px solid rgba(255,255,255,0.12)',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="count" fill="#E11D48" radius={[4, 4, 0, 0]} maxBarSize={44} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* Autonomous Pipeline Jobs Summary */}
        <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 flex flex-col justify-between space-y-5">
          <div>
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-sm font-display font-semibold text-white">Recent Autonomous Jobs</h3>
              <button
                onClick={() => setActiveModule('workflow')}
                className="text-xs text-zinc-400 hover:text-white inline-flex items-center gap-1 whitespace-nowrap"
              >
                Console <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {autoJobs.length === 0 ? (
              <div className="py-6 text-center space-y-3">
                <p className="text-xs text-zinc-400 leading-relaxed">
                  No autonomous cycles executed yet. Trigger a 15-stage run to automatically research, script, narrate, edit, thumbnail, verify quality, and queue for your explicit approval.
                </p>
                <button
                  onClick={() => setActiveModule('workflow')}
                  className="px-3.5 py-2 text-xs font-medium bg-white/[0.07] hover:bg-white/[0.12] text-white rounded-lg transition-colors whitespace-nowrap"
                >
                  Open Autonomous Engine
                </button>
              </div>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {autoJobs.slice(0, 4).map((job) => (
                  <div key={job.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-zinc-100 truncate">
                        {job.artifacts.seoTitle || job.artifacts.topic || job.niche}
                      </span>
                      <span
                        className={`text-[11px] font-mono shrink-0 ${
                          job.status === 'completed'
                            ? 'text-emerald-400'
                            : job.status === 'running' || job.status === 'queued'
                            ? 'text-sky-400'
                            : job.status === 'completed_with_warnings'
                            ? 'text-amber-400'
                            : job.status === 'failed'
                            ? 'text-rose-400'
                            : 'text-zinc-400'
                        }`}
                      >
                        {job.status.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <div className="text-[11px] text-zinc-500 mt-1">
                      {job.language} · {job.format} · {job.currentStage.replace(/_/g, ' ')}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="pt-4 border-t border-white/[0.06] grid grid-cols-3 gap-2 text-center">
            <div>
              <div className="text-base font-mono font-semibold tabular-nums text-white">
                {(settings?.geminiCallsCount ?? 0) + (todayUsage?.geminiCalls ?? 0)}
              </div>
              <div className="text-[11px] text-zinc-500">AI Calls</div>
            </div>
            <div>
              <div className="text-base font-mono font-semibold tabular-nums text-white">
                {(settings?.audioGeneratedCount ?? 0) + (todayUsage?.ttsCalls ?? 0)}
              </div>
              <div className="text-[11px] text-zinc-500">Voices</div>
            </div>
            <div>
              <div className="text-base font-mono font-semibold tabular-nums text-white">
                {(settings?.videosRenderedCount ?? 0) + (todayUsage?.videosRendered ?? 0)}
              </div>
              <div className="text-[11px] text-zinc-500">MP4s</div>
            </div>
          </div>
        </div>
      </section>

      {/* Quick Studio Launchers + Recent Activity */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-display font-semibold text-white">Direct Agent Access</h3>
          <div className="divide-y divide-white/[0.06]">
            {[
              { id: 'research' as const, label: 'Research Agent', meta: 'Google Search Grounded', icon: Search },
              { id: 'script' as const, label: 'Script Agent', meta: 'English · Hindi · Marathi', icon: FileText },
              { id: 'voice' as const, label: 'Voice Agent', meta: 'Gemini 3.8 TTS WAV', icon: Mic },
              { id: 'video' as const, label: 'Video & Editing Agent', meta: '16:9 & 9:16 FFmpeg MP4', icon: Film },
              { id: 'publishing' as const, label: 'Publishing Agent', meta: 'YouTube Data API v3', icon: UploadCloud },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveModule(item.id)}
                  className="w-full py-3 flex items-center justify-between gap-3 text-left hover:text-white group transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Icon className="w-4 h-4 text-zinc-500 group-hover:text-[#E11D48] transition-colors shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-zinc-200 group-hover:text-white truncate">
                        {item.label}
                      </div>
                      <div className="text-[11px] text-zinc-500 truncate">{item.meta}</div>
                    </div>
                  </div>
                  <ArrowUpRight className="w-3.5 h-3.5 text-zinc-600 group-hover:text-zinc-300 shrink-0" />
                </button>
              );
            })}
          </div>
        </div>

        {/* Recent Activity Log */}
        <div className="lg:col-span-2 bg-[#111318] border border-white/[0.08] rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-display font-semibold text-white">Recent Activity</h3>
            <span className="text-xs font-mono tabular-nums text-zinc-500">
              {activityLogs.length} events
            </span>
          </div>

          {!user ? (
            <div className="py-10 text-center space-y-3">
              <p className="text-xs text-zinc-400">
                Sign in with Google to persist studio projects, autonomous cycles, and activity logs.
              </p>
              <button
                onClick={() => void loginWithGoogle()}
                className="px-4 py-2 text-xs font-medium bg-[#E11D48] hover:bg-[#BE123C] text-white rounded-lg transition-colors whitespace-nowrap"
              >
                Sign in with Google
              </button>
            </div>
          ) : activityLogs.length === 0 ? (
            <div className="py-10 text-center text-xs text-zinc-500">
              No activity recorded yet. Trigger an autonomous cycle or use any studio agent.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-white/[0.08] text-[11px] text-zinc-500">
                    <th className="py-2 pr-4 font-medium">Module</th>
                    <th className="py-2 pr-4 font-medium">Action</th>
                    <th className="py-2 pr-4 font-medium">Status</th>
                    <th className="py-2 text-right font-medium">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] text-xs">
                  {activityLogs.slice(0, 8).map((log) => (
                    <tr key={log.id} className="hover:bg-white/[0.02]">
                      <td className="py-2.5 pr-4 text-zinc-300 font-medium whitespace-nowrap">
                        {log.module}
                      </td>
                      <td className="py-2.5 pr-4 text-zinc-200">
                        <div>{log.action}</div>
                        {log.details && <div className="text-[11px] text-zinc-500 truncate max-w-md">{log.details}</div>}
                      </td>
                      <td className="py-2.5 pr-4 whitespace-nowrap">
                        <span
                          className={`text-[11px] font-mono ${
                            log.status === 'success'
                              ? 'text-emerald-400'
                              : log.status === 'error'
                              ? 'text-rose-400'
                              : log.status === 'warning'
                              ? 'text-amber-400'
                              : 'text-sky-400'
                          }`}
                        >
                          {log.status}
                        </span>
                      </td>
                      <td className="py-2.5 text-right text-zinc-500 font-mono tabular-nums whitespace-nowrap">
                        {formatTimestamp(log.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
