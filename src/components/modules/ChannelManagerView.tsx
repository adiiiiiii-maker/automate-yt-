import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Edit3,
  ExternalLink,
  Loader2,
  RefreshCw,
  Tv,
  Unlink,
  X,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext';
import { apiUpdateYouTubeVideo } from '../../lib/apiClient';
import { YOUTUBE_CATEGORIES, YouTubeVideoItem } from '../../types/studio';

export function ChannelManagerView() {
  const {
    serverConfig,
    ytChannel,
    ytChannels,
    ytSelectedChannelId,
    ytNeedsReconnect,
    ytVideos,
    ytLoading,
    ytError,
    ytOAuthErrorDetail,
    clearYtError,
    ytSessionToken,
    connectYouTube,
    disconnectYouTube,
    selectYouTubeChannel,
    refreshYouTubeData,
    notify,
    logActivity,
  } = useStudio();

  const [switchingChannelId, setSwitchingChannelId] = useState<string | null>(null);
  const [editingVideo, setEditingVideo] = useState<YouTubeVideoItem | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editTags, setEditTags] = useState('');
  const [editPrivacy, setEditPrivacy] = useState('public');
  const [editCategory, setEditCategory] = useState('28');
  const [confirmSave, setConfirmSave] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);

  const openEditor = (v: YouTubeVideoItem) => {
    setEditingVideo(v);
    setEditTitle(v.title);
    setEditDesc(v.description);
    setEditTags(v.tags.join(', '));
    setEditPrivacy(v.privacyStatus);
    setEditCategory(v.categoryId || '28');
    setConfirmSave(false);
  };

  const handleSelectChannel = async (channelId: string) => {
    setSwitchingChannelId(channelId);
    try {
      await selectYouTubeChannel(channelId);
    } finally {
      setSwitchingChannelId(null);
    }
  };

  const submitVideoEdit = async () => {
    if (!editingVideo || !confirmSave) return;
    setSavingEdit(true);
    try {
      await apiUpdateYouTubeVideo(ytSessionToken, editingVideo.id, {
        title: editTitle.trim(),
        description: editDesc,
        tags: editTags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        categoryId: editCategory,
        privacyStatus: editPrivacy,
        userConfirmed: true,
      });
      await logActivity('Channel Manager', `Updated YouTube video: ${editTitle}`, 'success', `ID: ${editingVideo.id}`);
      notify('success', 'YouTube video metadata updated.');
      setEditingVideo(null);
      await refreshYouTubeData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to update video.');
    } finally {
      setSavingEdit(false);
    }
  };

  const copyUri = async (uri: string, label = 'OAuth callback URL') => {
    if (!uri) return;
    await navigator.clipboard.writeText(uri);
    notify('info', `${label} copied to clipboard.`);
  };

  const oauthDiag = serverConfig?.youtubeOAuthDiagnostics;
  const activeCallbackUrl =
    oauthDiag?.redirectUri ||
    serverConfig?.oauthCallbackUrl ||
    `${window.location.origin}/auth/youtube/callback`;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/[0.08] pb-5">
        <div>
          <h2 className="text-xl font-display font-bold text-white">YouTube Channel Manager</h2>
          <p className="text-xs text-zinc-400 mt-1">
            Automatic Google OAuth 2.0 discovery with AES-256-GCM encrypted server-side token storage, auto-refresh, and multi-channel selection.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {ytChannel ? (
            <>
              <button
                onClick={() => void refreshYouTubeData()}
                disabled={ytLoading}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 rounded-lg whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${ytLoading ? 'animate-spin' : ''}`} />
                Sync Channel
              </button>
              <button
                onClick={() => void disconnectYouTube()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-rose-950/50 hover:bg-rose-900/60 border border-rose-500/30 text-rose-200 rounded-lg whitespace-nowrap"
              >
                <Unlink className="w-3.5 h-3.5" />
                Disconnect
              </button>
            </>
          ) : (
            <button
              onClick={() => void connectYouTube()}
              disabled={!serverConfig?.youtubeOAuthConfigured}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[#E11D48] hover:bg-[#BE123C] disabled:opacity-45 text-white rounded-lg whitespace-nowrap"
            >
              <Tv className="w-4 h-4" />
              {ytNeedsReconnect ? 'Reconnect YouTube via Google OAuth 2.0' : 'Connect YouTube via Google OAuth 2.0'}
            </button>
          )}
        </div>
      </div>

      {ytNeedsReconnect && (
        <div className="bg-amber-950/30 border border-amber-500/35 rounded-xl px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-amber-200">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>
              Your YouTube authorization expired or was revoked. Reconnect once to refresh encrypted server-side tokens and resume autonomous publishing.
            </span>
          </div>
          <button
            onClick={() => void connectYouTube()}
            disabled={!serverConfig?.youtubeOAuthConfigured}
            className="px-3.5 py-1.5 text-xs font-medium bg-amber-500 hover:bg-amber-400 text-zinc-950 rounded-lg whitespace-nowrap shrink-0"
          >
            Reconnect Now
          </button>
        </div>
      )}

      {/* Structured OAuth Verification / Testing Mode / Error Diagnostics */}
      {(ytOAuthErrorDetail || ytError) && (
        <div className="bg-rose-950/30 border border-rose-500/35 rounded-xl p-5 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-rose-200">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{ytOAuthErrorDetail?.title || 'YouTube OAuth Error'}</span>
                {ytOAuthErrorDetail?.code && (
                  <code className="text-[11px] font-mono text-rose-300 bg-rose-500/15 px-1.5 py-0.5 rounded">
                    {ytOAuthErrorDetail.code}
                  </code>
                )}
              </div>
              <p className="text-xs text-rose-200/90 leading-relaxed">
                {ytOAuthErrorDetail?.message || ytError}
              </p>
            </div>
            <button
              onClick={clearYtError}
              className="text-rose-300/70 hover:text-white p-1"
              aria-label="Dismiss error"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {ytOAuthErrorDetail?.remediationSteps && ytOAuthErrorDetail.remediationSteps.length > 0 && (
            <div className="bg-[#0A0B0E] border border-white/[0.08] rounded-lg p-3.5 space-y-2">
              <div className="text-[11px] font-semibold text-white">
                How to fix this in Google Cloud Console:
              </div>
              <ol className="space-y-1.5 text-xs text-zinc-300 list-decimal list-inside leading-relaxed">
                {ytOAuthErrorDetail.remediationSteps.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ol>
            </div>
          )}
        </div>
      )}

      {/* Google OAuth Configuration & Testing Mode Verification Panel */}
      <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/[0.08] pb-3">
          <div>
            <h3 className="text-sm font-display font-semibold text-white">
              Google OAuth 2.0 Verification &amp; Redirect URI Diagnostics
            </h3>
            <p className="text-[11px] text-zinc-400 mt-0.5">
              Verified server-side OAuth Client ID, callback endpoint, required upload scopes, and Google Cloud Testing Mode guidance.
            </p>
          </div>
          <span
            className={`text-[11px] font-mono ${
              oauthDiag?.configured && oauthDiag?.clientIdFormatValid
                ? 'text-emerald-400'
                : 'text-amber-400'
            }`}
          >
            {oauthDiag?.configured && oauthDiag?.clientIdFormatValid
              ? 'OAuth Credentials Valid'
              : 'Needs OAuth Setup'}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div className="bg-[#0A0B0E] border border-white/[0.07] rounded-lg p-3 space-y-1">
            <div className="text-[11px] text-zinc-500">OAuth Client ID</div>
            <div className="font-mono text-zinc-200 truncate">
              {oauthDiag?.clientIdMasked || 'Not set'}
            </div>
            <div
              className={`text-[11px] font-mono ${
                oauthDiag?.clientIdFormatValid ? 'text-emerald-400' : 'text-amber-400'
              }`}
            >
              {oauthDiag?.clientIdFormatValid
                ? 'Valid *.apps.googleusercontent.com'
                : 'Must end in .apps.googleusercontent.com'}
            </div>
          </div>

          <div className="bg-[#0A0B0E] border border-white/[0.07] rounded-lg p-3 space-y-1">
            <div className="text-[11px] text-zinc-500">Token Storage &amp; Refresh</div>
            <div className="font-mono text-emerald-400">AES-256-GCM Server-Side</div>
            <div className="text-[11px] text-zinc-500">
              Offline refresh tokens stored strictly on backend
            </div>
          </div>

          <div className="bg-[#0A0B0E] border border-white/[0.07] rounded-lg p-3 space-y-1">
            <div className="text-[11px] text-zinc-500">Authorized YouTube Scopes</div>
            <div className="font-mono text-zinc-200">
              {oauthDiag?.requiredScopes?.length || 4} official scopes
            </div>
            <div className="text-[11px] text-zinc-500">
              youtube.upload · youtube.force-ssl · yt-analytics
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <div className="text-[11px] text-zinc-400 font-medium">
            Active Authorized Redirect URI (must match Google Cloud Console → Credentials → OAuth 2.0 Client ID):
          </div>
          <div className="flex items-center justify-between gap-3 bg-[#0A0B0E] border border-white/[0.1] rounded-lg px-3.5 py-2.5">
            <code className="text-xs text-sky-300 break-all">{activeCallbackUrl}</code>
            <button
              onClick={() => void copyUri(activeCallbackUrl, 'Active Redirect URI')}
              className="inline-flex items-center gap-1 text-xs text-zinc-300 hover:text-white shrink-0"
            >
              <Copy className="w-3.5 h-3.5" />
              Copy
            </button>
          </div>
        </div>

        {!ytChannel && (
          <div className="bg-[#0A0B0E] border border-white/[0.08] rounded-lg p-3.5 space-y-1.5 text-xs text-zinc-300">
            <div className="font-semibold text-white">
              Seeing Google &ldquo;Error 403: access_denied&rdquo; (App in Testing Mode)?
            </div>
            <p className="text-zinc-400 leading-relaxed">
              Google blocks sign-in for unverified OAuth apps in <strong>Testing</strong> status unless your Google account is explicitly whitelisted. Open <strong>Google Cloud Console → APIs &amp; Services → OAuth consent screen → Audience (Test users)</strong>, click <strong>+ Add users</strong>, add your Gmail address, click <strong>Save</strong>, and retry Connect YouTube. Also verify the exact Redirect URI above is added under <strong>Authorized redirect URIs</strong>.
            </p>
          </div>
        )}
      </div>

      {/* Multi-Channel Picker (Shown when Google account owns >1 YouTube channel) */}
      {ytChannels.length > 1 && (
        <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-display font-semibold text-white">
                Discovered YouTube Channels ({ytChannels.length})
              </h3>
              <p className="text-[11px] text-zinc-400 mt-0.5">
                Select your target channel once. NEXORA remembers your selection automatically on future logins and background runs.
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {ytChannels.map((ch) => {
              const isSelected = (ytSelectedChannelId || ytChannel?.id) === ch.id;
              return (
                <button
                  key={ch.id}
                  onClick={() => void handleSelectChannel(ch.id)}
                  disabled={switchingChannelId === ch.id}
                  className={`flex items-center justify-between gap-3 p-3 rounded-lg border text-left transition-colors ${
                    isSelected
                      ? 'bg-white/[0.07] border-[#E11D48]/60'
                      : 'bg-[#0A0B0E] border-white/[0.08] hover:border-white/[0.18]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {ch.thumbnailUrl ? (
                      <img
                        src={ch.thumbnailUrl}
                        alt={ch.title}
                        referrerPolicy="no-referrer"
                        className="w-9 h-9 rounded-full object-cover border border-white/10 shrink-0"
                      />
                    ) : (
                      <div className="w-9 h-9 rounded-full bg-zinc-800 flex items-center justify-center text-xs font-semibold text-white shrink-0">
                        {ch.title.charAt(0)}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white truncate">{ch.title}</div>
                      <div className="text-[11px] font-mono text-zinc-500 truncate">
                        {ch.subscriberCount.toLocaleString()} subs · {ch.videoCount} videos
                      </div>
                    </div>
                  </div>
                  {isSelected ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : switchingChannelId === ch.id ? (
                    <Loader2 className="w-4 h-4 text-zinc-400 animate-spin shrink-0" />
                  ) : (
                    <span className="text-[11px] text-zinc-400 shrink-0">Select</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Connected Channel Profile */}
      {ytChannel ? (
        <div className="space-y-6">
          <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="flex items-center gap-4 min-w-0">
              {ytChannel.thumbnailUrl ? (
                <img
                  src={ytChannel.thumbnailUrl}
                  alt={ytChannel.title}
                  referrerPolicy="no-referrer"
                  className="w-16 h-16 rounded-full object-cover border border-white/10 shrink-0"
                />
              ) : (
                <div className="w-16 h-16 rounded-full bg-zinc-800 flex items-center justify-center font-display font-bold text-lg text-white shrink-0">
                  {ytChannel.title.charAt(0)}
                </div>
              )}
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-display font-bold text-white truncate">{ytChannel.title}</h3>
                  {ytChannel.customUrl && (
                    <span className="text-xs text-zinc-400 font-mono">{ytChannel.customUrl}</span>
                  )}
                  <span className="text-[11px] font-mono text-emerald-400">Encrypted Token Active</span>
                </div>
                <p className="text-xs text-zinc-400 line-clamp-2 max-w-2xl">
                  {ytChannel.description || 'No channel description configured.'}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-6 shrink-0 border-t md:border-t-0 md:border-l border-white/[0.08] pt-4 md:pt-0 md:pl-6">
              <div>
                <div className="text-[11px] text-zinc-500">Subscribers</div>
                <div className="text-lg font-mono font-semibold tabular-nums text-white">
                  {ytChannel.hiddenSubscriberCount ? 'Hidden' : ytChannel.subscriberCount.toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-zinc-500">Total Views</div>
                <div className="text-lg font-mono font-semibold tabular-nums text-white">
                  {ytChannel.viewCount.toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-zinc-500">Videos</div>
                <div className="text-lg font-mono font-semibold tabular-nums text-white">
                  {ytChannel.videoCount.toLocaleString()}
                </div>
              </div>
            </div>
          </div>

          {/* Uploaded Videos Table */}
          <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-display font-semibold text-white">Uploaded Channel Videos</h3>
              <span className="text-xs font-mono tabular-nums text-zinc-500">{ytVideos.length} loaded</span>
            </div>

            {ytLoading ? (
              <div className="py-10 flex items-center justify-center gap-2 text-xs text-zinc-400">
                <Loader2 className="w-4 h-4 animate-spin" />
                Fetching real videos from YouTube Data API v3...
              </div>
            ) : ytVideos.length === 0 ? (
              <div className="py-10 text-center text-xs text-zinc-500">
                No uploaded videos found on this channel yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-[11px] text-zinc-500">
                      <th className="py-2 pr-4 font-medium">Video</th>
                      <th className="py-2 pr-4 font-medium">Visibility</th>
                      <th className="py-2 pr-4 text-right font-medium">Views</th>
                      <th className="py-2 pr-4 text-right font-medium">Likes</th>
                      <th className="py-2 pr-4 text-right font-medium">Comments</th>
                      <th className="py-2 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06] text-xs">
                    {ytVideos.map((v) => (
                      <tr key={v.id} className="hover:bg-white/[0.02]">
                        <td className="py-3 pr-4">
                          <div className="flex items-center gap-3">
                            {v.thumbnailUrl ? (
                              <img
                                src={v.thumbnailUrl}
                                alt={v.title}
                                referrerPolicy="no-referrer"
                                className="w-20 h-11 rounded object-cover border border-white/[0.08] shrink-0"
                              />
                            ) : (
                              <div className="w-20 h-11 rounded bg-zinc-900 border border-white/[0.08] shrink-0" />
                            )}
                            <div className="min-w-0">
                              <div className="font-medium text-zinc-100 truncate max-w-sm">{v.title}</div>
                              <div className="text-[11px] text-zinc-500 font-mono">
                                {new Date(v.publishedAt).toLocaleDateString()}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 pr-4 whitespace-nowrap text-zinc-300 capitalize">
                          {v.publishAt ? `Scheduled (${new Date(v.publishAt).toLocaleDateString()})` : v.privacyStatus}
                        </td>
                        <td className="py-3 pr-4 text-right font-mono tabular-nums text-zinc-200">
                          {v.viewCount.toLocaleString()}
                        </td>
                        <td className="py-3 pr-4 text-right font-mono tabular-nums text-zinc-200">
                          {v.likeCount.toLocaleString()}
                        </td>
                        <td className="py-3 pr-4 text-right font-mono tabular-nums text-zinc-200">
                          {v.commentCount.toLocaleString()}
                        </td>
                        <td className="py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            <button
                              onClick={() => openEditor(v)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 rounded-md"
                            >
                              <Edit3 className="w-3 h-3" />
                              Edit
                            </button>
                            <a
                              href={`https://www.youtube.com/watch?v=${v.id}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="p-1.5 text-zinc-400 hover:text-white"
                              aria-label="Open on YouTube"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : (
        serverConfig?.youtubeOAuthConfigured && (
          <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-10 text-center space-y-4">
            <Tv className="w-8 h-8 text-zinc-600 mx-auto" />
            <div className="space-y-1">
              <h3 className="text-sm font-display font-semibold text-white">No YouTube Channel Connected</h3>
              <p className="text-xs text-zinc-400 max-w-md mx-auto">
                Authorize your YouTube channel with official Google OAuth 2.0 to inspect live subscriber counts, manage uploaded videos, view analytics, and publish directly.
              </p>
            </div>
            <button
              onClick={() => void connectYouTube()}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-medium bg-[#E11D48] hover:bg-[#BE123C] text-white rounded-lg"
            >
              <Tv className="w-4 h-4" />
              Connect YouTube Account
            </button>
          </div>
        )
      )}

      {/* Video Metadata Edit Confirmation Modal */}
      {editingVideo && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#111318] border border-white/[0.12] rounded-xl max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-display font-semibold text-white">Update Live YouTube Video</h3>
              <button onClick={() => setEditingVideo(null)} className="text-zinc-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-xs text-zinc-400">Title</label>
                <input
                  type="text"
                  maxLength={100}
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full h-9 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-xs text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs text-zinc-400">Description</label>
                <textarea
                  rows={4}
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  className="w-full p-2.5 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-xs text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs text-zinc-400">Tags (comma separated)</label>
                <input
                  type="text"
                  value={editTags}
                  onChange={(e) => setEditTags(e.target.value)}
                  className="w-full h-9 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-xs text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs text-zinc-400">Privacy</label>
                  <select
                    value={editPrivacy}
                    onChange={(e) => setEditPrivacy(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-xs text-white"
                  >
                    <option value="private">Private</option>
                    <option value="unlisted">Unlisted</option>
                    <option value="public">Public</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-xs text-zinc-400">Category</label>
                  <select
                    value={editCategory}
                    onChange={(e) => setEditCategory(e.target.value)}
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

              <label className="flex items-start gap-2.5 pt-2 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmSave}
                  onChange={(e) => setConfirmSave(e.target.checked)}
                  className="mt-0.5 accent-[#E11D48]"
                />
                <span>
                  I confirm updating this live video&rsquo;s metadata and visibility on my YouTube channel.
                </span>
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setEditingVideo(null)}
                className="px-4 py-2 text-xs text-zinc-300 hover:text-white bg-white/[0.06] rounded-lg"
              >
                Cancel
              </button>
              <button
                onClick={() => void submitVideoEdit()}
                disabled={!confirmSave || savingEdit}
                className="px-4 py-2 text-xs font-medium bg-[#E11D48] hover:bg-[#BE123C] disabled:opacity-45 text-white rounded-lg"
              >
                {savingEdit ? 'Saving...' : 'Confirm & Update on YouTube'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
