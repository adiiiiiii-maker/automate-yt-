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
import { Cpu, Loader2, RefreshCw, Tv } from 'lucide-react';
import { useStudio } from '../../context/StudioContext';
import { apiFetchYouTubeAnalytics } from '../../lib/apiClient';
import { YouTubeAnalyticsResponse } from '../../types/studio';

export function AnalyticsView() {
  const {
    user,
    ytChannel,
    ytVideos,
    ytSessionToken,
    analyticsInsight,
    runAnalyticsOptimizer,
    setActiveModule,
  } = useStudio();
  const [rangeDays, setRangeDays] = useState<7 | 28 | 90>(28);
  const [loading, setLoading] = useState(false);
  const [optimizing, setOptimizing] = useState(false);
  const [data, setData] = useState<YouTubeAnalyticsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (!ytChannel) {
      setData(null);
      return;
    }
    setLoading(true);
    setError(null);
    apiFetchYouTubeAnalytics(ytSessionToken, rangeDays)
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Analytics fetch failed.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [ytChannel, ytSessionToken, rangeDays]);

  const handleRunOptimizer = async () => {
    setOptimizing(true);
    try {
      await runAnalyticsOptimizer();
    } finally {
      setOptimizing(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/[0.08] pb-5">
        <div>
          <h2 className="text-xl font-display font-bold text-white">
            {ytChannel ? `Channel Analytics · ${ytChannel.title}` : 'Channel Analytics & Optimization Agent'}
          </h2>
          <p className="text-xs text-zinc-400 mt-1">
            Authentic performance metrics from YouTube Analytics API paired with the autonomous Next-Content Optimization Agent.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {user && (
            <button
              onClick={() => void handleRunOptimizer()}
              disabled={optimizing}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-white/[0.08] hover:bg-white/[0.14] disabled:opacity-50 text-white rounded-lg whitespace-nowrap"
            >
              {optimizing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              {optimizing ? 'Analyzing...' : 'Run Analytics Agent'}
            </button>
          )}
          {ytChannel && (
            <div className="inline-flex items-center gap-1 p-1 bg-[#111318] border border-white/[0.08] rounded-lg shrink-0">
              {([7, 28, 90] as const).map((days) => (
                <button
                  key={days}
                  onClick={() => setRangeDays(days)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    rangeDays === days ? 'bg-[#E11D48] text-white' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Last {days}d
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Analytics Agent & Next Content Optimization Panel */}
      <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-[#E11D48]" />
            <h3 className="text-sm font-display font-semibold text-white">
              Analytics Agent · Next Content Optimization
            </h3>
          </div>
          {analyticsInsight && (
            <span className="text-[11px] font-mono text-zinc-500">
              Updated {new Date(analyticsInsight.updatedAt).toLocaleString()} · Recommended format:{' '}
              <span className="text-emerald-400">{analyticsInsight.recommendedFormat}</span>
            </span>
          )}
        </div>

        {!analyticsInsight ? (
          <p className="text-xs text-zinc-400 leading-relaxed">
            No optimization directives computed yet. Click <strong>Run Analytics Agent</strong> above (or execute an autonomous pipeline cycle) to analyze your real YouTube performance and guide future topic selection automatically.
          </p>
        ) : (
          <div className="space-y-4">
            <p className="text-xs text-zinc-300 leading-relaxed">{analyticsInsight.summary}</p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="bg-[#0A0B0E] border border-white/[0.07] rounded-lg p-3.5 space-y-2">
                <div className="text-[11px] font-medium text-emerald-400">Winning Patterns</div>
                <ul className="space-y-1.5 text-xs text-zinc-300">
                  {analyticsInsight.winningPatterns.map((p, i) => (
                    <li key={i} className="leading-relaxed">• {p}</li>
                  ))}
                </ul>
              </div>
              <div className="bg-[#0A0B0E] border border-white/[0.07] rounded-lg p-3.5 space-y-2">
                <div className="text-[11px] font-medium text-sky-400">Recommended Next Topics</div>
                <ul className="space-y-1.5 text-xs text-zinc-300">
                  {analyticsInsight.recommendedTopics.map((t, i) => (
                    <li key={i} className="leading-relaxed">• {t}</li>
                  ))}
                </ul>
              </div>
              <div className="bg-[#0A0B0E] border border-white/[0.07] rounded-lg p-3.5 space-y-2">
                <div className="text-[11px] font-medium text-amber-400">Topics / Angles to Avoid</div>
                <ul className="space-y-1.5 text-xs text-zinc-300">
                  {analyticsInsight.avoidTopics.map((a, i) => (
                    <li key={i} className="leading-relaxed">• {a}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        )}
      </div>

      {!ytChannel ? (
        <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-10 text-center space-y-4">
          <Tv className="w-8 h-8 text-zinc-600 mx-auto" />
          <div className="space-y-1">
            <h3 className="text-sm font-display font-semibold text-white">
              Connect YouTube to Unlock Authentic Channel Analytics
            </h3>
            <p className="text-xs text-zinc-400 max-w-md mx-auto">
              NEXORA strictly avoids simulated analytics. Connect your YouTube channel via Google OAuth 2.0 to pull real YouTube Analytics API reports and feed live retention signals into the Analytics Agent.
            </p>
          </div>
          <button
            onClick={() => setActiveModule('channel')}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-medium bg-[#E11D48] hover:bg-[#BE123C] text-white rounded-lg"
          >
            <Tv className="w-4 h-4" />
            Go to Channel Manager
          </button>
        </div>
      ) : (
        <>
          {error && (
            <div className="bg-rose-950/30 border border-rose-500/30 rounded-lg px-4 py-3 text-xs text-rose-300">
              {error}
            </div>
          )}

          {data && !data.available && (
            <div className="bg-amber-950/25 border border-amber-500/25 rounded-lg px-4 py-3 text-xs text-amber-200">
              {data.reason}
            </div>
          )}

          {/* KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-4 space-y-1">
              <div className="text-xs text-zinc-400">Views ({rangeDays}d)</div>
              <div className="text-xl font-mono font-semibold tabular-nums text-white">
                {loading ? '...' : data?.available ? data.totals.views.toLocaleString() : '—'}
              </div>
            </div>
            <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-4 space-y-1">
              <div className="text-xs text-zinc-400">Watch Time (hrs)</div>
              <div className="text-xl font-mono font-semibold tabular-nums text-white">
                {loading ? '...' : data?.available ? (data.totals.watchTimeMinutes / 60).toFixed(1) : '—'}
              </div>
            </div>
            <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-4 space-y-1">
              <div className="text-xs text-zinc-400">Net Subscribers</div>
              <div className="text-xl font-mono font-semibold tabular-nums text-white">
                {loading
                  ? '...'
                  : data?.available
                  ? `${data.totals.netSubscribers >= 0 ? '+' : ''}${data.totals.netSubscribers.toLocaleString()}`
                  : '—'}
              </div>
            </div>
            <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-4 space-y-1">
              <div className="text-xs text-zinc-400">Avg View Duration</div>
              <div className="text-xl font-mono font-semibold tabular-nums text-white">
                {loading ? '...' : data?.available ? `${data.totals.averageViewDurationSec}s` : '—'}
              </div>
            </div>
            <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-4 space-y-1">
              <div className="text-xs text-zinc-400">Engagement</div>
              <div className="text-xl font-mono font-semibold tabular-nums text-white">
                {loading
                  ? '...'
                  : data?.available
                  ? (data.totals.likes + data.totals.comments + data.totals.shares).toLocaleString()
                  : '—'}
              </div>
            </div>
          </div>

          {/* Historical Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-4">
              <h3 className="text-sm font-display font-semibold text-white">Daily Views</h3>
              <div className="h-64">
                {loading ? (
                  <div className="h-full flex items-center justify-center text-xs text-zinc-400 gap-2">
                    <Loader2 className="w-4 h-4 animate-spin" /> Loading daily reports...
                  </div>
                ) : data?.rows?.length ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={data.rows} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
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
                      <Area type="monotone" dataKey="views" stroke="#E11D48" fill="#E11D48" fillOpacity={0.2} />
                    </AreaChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-xs text-zinc-500">
                    No YouTube Analytics data rows available for this date range.
                  </div>
                )}
              </div>
            </div>

            <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-4">
              <h3 className="text-sm font-display font-semibold text-white">Watch Time (Minutes / Day)</h3>
              <div className="h-64">
                {data?.rows?.length ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.rows} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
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
                      <Bar dataKey="estimatedMinutesWatched" fill="#3B82F6" radius={[3, 3, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-xs text-zinc-500">
                    No watch-time rows returned for this window.
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Video Performance Table */}
          <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-4">
            <h3 className="text-sm font-display font-semibold text-white">Video Performance Breakdown</h3>
            {ytVideos.length === 0 ? (
              <p className="text-xs text-zinc-500">No videos loaded from your channel yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-[11px] text-zinc-500">
                      <th className="py-2 pr-4 font-medium">Title</th>
                      <th className="py-2 pr-4 text-right font-medium">Views</th>
                      <th className="py-2 pr-4 text-right font-medium">Likes</th>
                      <th className="py-2 pr-4 text-right font-medium">Comments</th>
                      <th className="py-2 text-right font-medium">Engagement Rate</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06] text-xs">
                    {ytVideos.slice(0, 12).map((v) => {
                      const engRate =
                        v.viewCount > 0 ? (((v.likeCount + v.commentCount) / v.viewCount) * 100).toFixed(2) : '0.00';
                      return (
                        <tr key={v.id}>
                          <td className="py-2.5 pr-4 text-zinc-200 truncate max-w-md">{v.title}</td>
                          <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-zinc-200">
                            {v.viewCount.toLocaleString()}
                          </td>
                          <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-zinc-300">
                            {v.likeCount.toLocaleString()}
                          </td>
                          <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-zinc-300">
                            {v.commentCount.toLocaleString()}
                          </td>
                          <td className="py-2.5 text-right font-mono tabular-nums text-emerald-400">{engRate}%</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
