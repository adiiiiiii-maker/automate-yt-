import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Film,
  Loader2,
  ShieldCheck,
  Tv,
  UploadCloud,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext';
import { apiUploadYouTubeVideoWithProgress } from '../../lib/apiClient';
import { createPublishingEntry, updatePublishingEntryStatus } from '../../lib/firestoreService';
import { PrivacyStatus, YOUTUBE_CATEGORIES } from '../../types/studio';

export function VideoPublishingView() {
  const {
    user,
    settings,
    draft,
    ytChannel,
    ytSessionToken,
    publishingHistory,
    setActiveModule,
    refreshYouTubeData,
    notify,
    logActivity,
  } = useStudio();

  const [title, setTitle] = useState(draft.seo?.titles?.[0] || draft.topic || draft.script?.title || '');
  const [description, setDescription] = useState(draft.seo?.description || '');
  const [tagsText, setTagsText] = useState(draft.seo?.tags?.join(', ') || '');
  const [categoryId, setCategoryId] = useState(settings?.defaultCategory || '28');
  const [privacyStatus, setPrivacyStatus] = useState<PrivacyStatus>(settings?.defaultPrivacy || 'public');
  const [scheduleEnabled, setScheduleEnabled] = useState(false);
  const [scheduledAt, setScheduledAt] = useState('');
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [useRenderedMp4, setUseRenderedMp4] = useState(Boolean(draft.video));
  const [approvedByUser, setApprovedByUser] = useState(false);

  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (draft.video) setUseRenderedMp4(true);
    if (draft.seo?.titles?.[0] && !title) setTitle(draft.seo.titles[0]);
    if (draft.seo?.description && !description) setDescription(draft.seo.description);
    if (draft.seo?.tags?.length && !tagsText) setTagsText(draft.seo.tags.join(', '));
  }, [draft.video, draft.seo]);

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!approvedByUser) {
      setError('Explicit creator approval is required before publishing to YouTube.');
      return;
    }
    if (!title.trim()) {
      setError('Video title is required.');
      return;
    }
    if (!videoFile && !(useRenderedMp4 && draft.video)) {
      setError('Select an MP4 file from your computer or render a video in AI Video Creator first.');
      return;
    }
    if (!ytChannel) {
      setError('Connect your YouTube channel via OAuth 2.0 in Channel Manager before uploading.');
      return;
    }
    if (scheduleEnabled && !scheduledAt) {
      setError('Choose a future date and time for scheduled publishing.');
      return;
    }
    if (scheduleEnabled && scheduledAt) {
      const targetMs = new Date(scheduledAt).getTime();
      if (!Number.isFinite(targetMs) || targetMs <= Date.now() + 60_000) {
        setError('Scheduled publish time must be at least 1 minute in the future.');
        return;
      }
    }

    setUploading(true);
    setProgress(5);

    let historyDocId: string | null = null;
    if (user) {
      try {
        historyDocId = await createPublishingEntry(user.uid, {
          title: title.trim(),
          description,
          categoryId,
          privacyStatus: scheduleEnabled ? 'private' : privacyStatus,
          scheduledAt: scheduleEnabled ? scheduledAt : '',
          status: 'uploading',
        });
      } catch {
        // Continue upload even if history pre-log fails
      }
    }

    try {
      const form = new FormData();
      form.append('title', title.trim());
      form.append('description', description);
      form.append('tags', tagsText);
      form.append('categoryId', categoryId);
      form.append('privacyStatus', scheduleEnabled ? 'private' : privacyStatus);
      form.append('approvedByUser', 'true');
      if (scheduleEnabled && scheduledAt) {
        form.append('publishAt', new Date(scheduledAt).toISOString());
      }
      if (draft.thumbnailDataUrl) {
        form.append('thumbnailBase64', draft.thumbnailDataUrl);
      }

      if (videoFile) {
        form.append('videoFile', videoFile);
      } else if (useRenderedMp4 && draft.video) {
        form.append('renderedVideoId', draft.video.videoId);
      }

      const result = await apiUploadYouTubeVideoWithProgress(ytSessionToken, form, setProgress);

      if (historyDocId) {
        await updatePublishingEntryStatus(historyDocId, {
          status: result.scheduled ? 'scheduled' : 'published',
          youtubeVideoId: result.videoId,
          youtubeUrl: result.youtubeUrl,
        });
      }

      await logActivity(
        'Video Publishing',
        result.scheduled ? `Scheduled video: ${title}` : `Published video: ${title}`,
        'success',
        result.youtubeUrl
      );
      notify('success', `Uploaded to YouTube successfully (${result.videoId}).`);
      void refreshYouTubeData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'YouTube upload failed.';
      setError(msg);
      if (historyDocId) {
        await updatePublishingEntryStatus(historyDocId, {
          status: 'failed',
          errorMessage: msg,
        });
      }
      await logActivity('Video Publishing', `Upload failed: ${title}`, 'error', msg);
      notify('error', msg);
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/[0.08] pb-5">
        <div>
          <h2 className="text-xl font-display font-bold text-white">Video Publishing</h2>
          <p className="text-xs text-zinc-400 mt-1">
            Upload real MP4 files directly to YouTube via Data API v3 resumable upload with scheduling, progress tracking, and mandatory creator approval.
          </p>
        </div>

        {!ytChannel && (
          <button
            onClick={() => setActiveModule('channel')}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-white/[0.08] hover:bg-white/[0.14] text-white rounded-lg whitespace-nowrap shrink-0"
          >
            <Tv className="w-3.5 h-3.5" />
            Connect YouTube Channel
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Upload Form */}
        <form
          onSubmit={handlePublish}
          className="lg:col-span-7 bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-4"
        >
          {/* Video Source Selector */}
          <div className="space-y-2 pb-3 border-b border-white/[0.06]">
            <div className="text-xs font-semibold text-white">1. MP4 Video Source</div>
            {draft.video && (
              <label className="flex items-center justify-between gap-3 p-3 rounded-lg bg-[#0A0B0E] border border-white/[0.08] cursor-pointer">
                <div className="flex items-center gap-2.5 text-xs text-zinc-200">
                  <input
                    type="checkbox"
                    checked={useRenderedMp4 && !videoFile}
                    onChange={(e) => {
                      setUseRenderedMp4(e.target.checked);
                      if (e.target.checked) setVideoFile(null);
                    }}
                    className="accent-[#E11D48]"
                  />
                  <Film className="w-4 h-4 text-[#E11D48] shrink-0" />
                  <span>
                    Use Rendered AI Video ({draft.video.format} · {draft.video.durationSec}s ·{' '}
                    {(draft.video.sizeBytes / (1024 * 1024)).toFixed(2)} MB)
                  </span>
                </div>
              </label>
            )}

            <div className="space-y-1">
              <label className="block text-[11px] text-zinc-400">Or upload an actual MP4 file from disk</label>
              <input
                type="file"
                accept="video/mp4,.mp4"
                onChange={(e) => {
                  const file = e.target.files?.[0] || null;
                  setVideoFile(file);
                  if (file) setUseRenderedMp4(false);
                }}
                className="w-full text-xs text-zinc-400 file:mr-3 file:py-2 file:px-3.5 file:rounded-lg file:border-0 file:text-xs file:font-medium file:bg-white/[0.08] file:text-white hover:file:bg-white/[0.14]"
              />
            </div>
          </div>

          {/* Metadata */}
          <div className="space-y-3">
            <div className="space-y-1">
              <div className="flex justify-between text-xs">
                <label className="text-zinc-300 font-medium">Title</label>
                <span className="font-mono tabular-nums text-zinc-500">{title.length} / 100</span>
              </div>
              <input
                type="text"
                maxLength={100}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Enter YouTube video title"
                className="w-full h-10 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-sm text-white"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs text-zinc-300 font-medium">Description</label>
              <textarea
                rows={5}
                maxLength={5000}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Video description, timestamps, links, hashtags..."
                className="w-full p-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-xs text-zinc-200 leading-relaxed"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs text-zinc-300 font-medium">Tags (comma separated)</label>
              <input
                type="text"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="youtube automation, ai tools, creator workflow"
                className="w-full h-9 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-xs text-white"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs text-zinc-300 font-medium">Category</label>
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
              <div className="space-y-1">
                <label className="text-xs text-zinc-300 font-medium">Privacy</label>
                <select
                  value={privacyStatus}
                  disabled={scheduleEnabled}
                  onChange={(e) => setPrivacyStatus(e.target.value as PrivacyStatus)}
                  className="w-full h-9 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-xs text-white disabled:opacity-50"
                >
                  <option value="private">Private</option>
                  <option value="unlisted">Unlisted</option>
                  <option value="public">Public</option>
                </select>
              </div>
            </div>

            <div className="pt-2 space-y-2">
              <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={scheduleEnabled}
                  onChange={(e) => setScheduleEnabled(e.target.checked)}
                  className="accent-[#E11D48]"
                />
                Schedule publication date &amp; time
              </label>
              {scheduleEnabled && (
                <input
                  type="datetime-local"
                  value={scheduledAt}
                  onChange={(e) => setScheduledAt(e.target.value)}
                  className="w-full h-9 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-xs text-white"
                />
              )}
            </div>
          </div>

          {/* Mandatory Creator Approval Gate */}
          <div className="p-3.5 rounded-lg bg-[#0A0B0E] border border-white/[0.1] space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-white">
              <ShieldCheck className="w-4 h-4 text-amber-400" />
              Mandatory Pre-Publish Approval
            </div>
            <label className="flex items-start gap-2.5 text-xs text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={approvedByUser}
                onChange={(e) => setApprovedByUser(e.target.checked)}
                className="mt-0.5 accent-[#E11D48]"
              />
              <span>
                I have reviewed the video, audio, thumbnail, and metadata, confirmed all assets comply with YouTube copyright policies, and explicitly approve uploading to{' '}
                <strong>{ytChannel ? ytChannel.title : 'my connected YouTube channel'}</strong>.
              </span>
            </label>
          </div>

          {uploading && (
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs text-zinc-300">
                <span>Uploading to YouTube Data API v3...</span>
                <span className="font-mono tabular-nums">{progress}%</span>
              </div>
              <div className="h-2 rounded-full bg-white/[0.08] overflow-hidden">
                <div
                  className="h-full bg-[#E11D48] transition-all duration-200"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>
          )}

          {error && (
            <div className="bg-rose-950/30 border border-rose-500/30 rounded-lg px-4 py-3 text-xs text-rose-300">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={uploading || !approvedByUser}
            className="w-full h-10 inline-flex items-center justify-center gap-2 bg-[#E11D48] hover:bg-[#BE123C] disabled:opacity-45 text-white text-xs font-medium rounded-lg transition-colors"
          >
            {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <UploadCloud className="w-4 h-4" />}
            {uploading
              ? 'Uploading to YouTube...'
              : scheduleEnabled
              ? 'Approve & Schedule on YouTube'
              : 'Approve & Publish to YouTube'}
          </button>
        </form>

        {/* Right Column: Attached Thumbnail + Publishing History */}
        <div className="lg:col-span-5 space-y-6">
          <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-display font-semibold text-white">Attached Thumbnail</h3>
              <button
                onClick={() => setActiveModule('thumbnail')}
                className="text-xs text-rose-400 hover:text-rose-300"
              >
                Edit in Studio
              </button>
            </div>
            {draft.thumbnailDataUrl ? (
              <img
                src={draft.thumbnailDataUrl}
                alt="Prepared YouTube thumbnail"
                className="w-full aspect-video rounded-lg object-cover border border-white/[0.08]"
              />
            ) : (
              <div className="aspect-video rounded-lg bg-[#0A0B0E] border border-white/[0.08] flex items-center justify-center text-xs text-zinc-500 p-4 text-center">
                No custom thumbnail attached yet. Design one in Thumbnail Studio to upload alongside your video.
              </div>
            )}
          </div>

          <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-display font-semibold text-white">Publishing History</h3>
              <span className="text-xs font-mono tabular-nums text-zinc-500">
                {publishingHistory.length} records
              </span>
            </div>

            {publishingHistory.length === 0 ? (
              <p className="text-xs text-zinc-500">
                {user
                  ? 'No YouTube publish attempts recorded yet.'
                  : 'Sign in with Google to track publishing history in Firestore.'}
              </p>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {publishingHistory.slice(0, 8).map((entry) => (
                  <div key={entry.id} className="py-3 first:pt-0 last:pb-0 space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-medium text-zinc-100 truncate">{entry.title}</span>
                      <span
                        className={`text-[11px] font-mono shrink-0 ${
                          entry.status === 'published'
                            ? 'text-emerald-400'
                            : entry.status === 'scheduled'
                            ? 'text-sky-400'
                            : entry.status === 'failed'
                            ? 'text-rose-400'
                            : 'text-amber-400'
                        }`}
                      >
                        {entry.status}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-zinc-500">
                      <span>
                        {entry.privacyStatus}
                        {entry.scheduledAt ? ` · ${entry.scheduledAt}` : ''}
                      </span>
                      {entry.youtubeUrl && (
                        <a
                          href={entry.youtubeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-zinc-300 hover:text-white"
                        >
                          <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                          Watch
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                    {entry.errorMessage && (
                      <p className="text-[11px] text-rose-400 line-clamp-2">{entry.errorMessage}</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
