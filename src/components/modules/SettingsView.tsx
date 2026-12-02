import React, { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  CheckCircle2,
  Copy,
  Loader2,
  RefreshCw,
  Save,
  ShieldCheck,
  Tv,
  X,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext';
import { apiFetchMediaProvidersStatus, apiTestMediaProviders } from '../../lib/apiClient';
import { firebaseProjectMeta } from '../../lib/firebase';
import { updateUserPreferences } from '../../lib/firestoreService';
import {
  MediaProviderStatusInfo,
  MediaProviderTestResult,
  PrivacyStatus,
  StockMediaProviderId,
  StudioLanguage,
  VideoFormat,
  YOUTUBE_CATEGORIES,
} from '../../types/studio';

export function SettingsView() {
  const {
    user,
    loginWithGoogle,
    settings,
    serverConfig,
    autoConfig,
    saveAutonomousConfig,
    ytChannel,
    connectYouTube,
    disconnectYouTube,
    notify,
    logActivity,
  } = useStudio();

  const [displayName, setDisplayName] = useState(settings?.displayName || user?.displayName || '');
  const [defaultLanguage, setDefaultLanguage] = useState<StudioLanguage>(
    settings?.defaultLanguage || 'English'
  );
  const [defaultFormat, setDefaultFormat] = useState<VideoFormat>(settings?.defaultFormat || '16:9');
  const [defaultPrivacy, setDefaultPrivacy] = useState<PrivacyStatus>(
    settings?.defaultPrivacy || 'public'
  );
  const [defaultCategory, setDefaultCategory] = useState(settings?.defaultCategory || '28');
  const [requirePublishApproval, setRequirePublishApproval] = useState(
    settings?.requirePublishApproval ?? true
  );
  const [autoSaveOutputs, setAutoSaveOutputs] = useState(settings?.autoSaveOutputs ?? true);
  const [saving, setSaving] = useState(false);

  const [mediaProviders, setMediaProviders] = useState<MediaProviderStatusInfo[]>(
    serverConfig?.mediaProviders || []
  );
  const [providerOrder, setProviderOrder] = useState<StockMediaProviderId[]>(
    autoConfig?.preferredMediaProviders || serverConfig?.mediaProviderOrder || ['pixabay', 'unsplash']
  );
  const [savingOrder, setSavingOrder] = useState(false);
  const [testingProviders, setTestingProviders] = useState(false);
  const [testResults, setTestResults] = useState<Record<string, MediaProviderTestResult>>({});
  const [showDeployGuide, setShowDeployGuide] = useState(false);

  useEffect(() => {
    if (!settings) return;
    setDisplayName(settings.displayName);
    setDefaultLanguage(settings.defaultLanguage);
    setDefaultFormat(settings.defaultFormat);
    setDefaultPrivacy(settings.defaultPrivacy);
    setDefaultCategory(settings.defaultCategory);
    setRequirePublishApproval(settings.requirePublishApproval);
    setAutoSaveOutputs(settings.autoSaveOutputs);
  }, [settings]);

  useEffect(() => {
    let active = true;
    apiFetchMediaProvidersStatus()
      .then((res) => {
        if (!active) return;
        setMediaProviders(res.providers);
        setProviderOrder(res.activeOrder);
      })
      .catch(() => {
        if (active && serverConfig?.mediaProviders) {
          setMediaProviders(serverConfig.mediaProviders);
        }
      });
    return () => {
      active = false;
    };
  }, [user, autoConfig?.preferredMediaProviders, serverConfig?.mediaProviders]);

  const handleSavePreferences = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      notify('error', 'Sign in with Google to save preferences.');
      return;
    }
    setSaving(true);
    try {
      await updateUserPreferences(user.uid, {
        displayName,
        defaultLanguage,
        defaultFormat,
        defaultPrivacy,
        defaultCategory,
        requirePublishApproval,
        autoSaveOutputs,
      });
      await logActivity('Settings', 'Updated studio preferences', 'success', `${defaultLanguage} · ${defaultFormat}`);
      notify('success', 'Studio preferences saved to Firestore.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save preferences.');
    } finally {
      setSaving(false);
    }
  };

  const moveProvider = async (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= providerOrder.length) return;
    const nextOrder = [...providerOrder];
    const [moved] = nextOrder.splice(index, 1);
    nextOrder.splice(target, 0, moved);
    setProviderOrder(nextOrder);

    // Re-sort displayed stock providers while keeping Sharp always last
    setMediaProviders((prev) => {
      const sharpItem = prev.find((p) => p.id === 'sharp-original');
      const byId = new Map(prev.map((p) => [p.id, p]));
      const ordered = nextOrder
        .map((id, i) => {
          const item = byId.get(id);
          return item ? { ...item, priority: i + 1 } : null;
        })
        .filter((x): x is MediaProviderStatusInfo => Boolean(x));
      if (sharpItem) ordered.push({ ...sharpItem, priority: ordered.length + 1 });
      return ordered;
    });

    if (user) {
      setSavingOrder(true);
      try {
        await saveAutonomousConfig({ preferredMediaProviders: nextOrder });
      } finally {
        setSavingOrder(false);
      }
    }
  };

  const handleVerifyProviders = async () => {
    setTestingProviders(true);
    try {
      const { results } = await apiTestMediaProviders();
      const map: Record<string, MediaProviderTestResult> = {};
      for (const r of results) {
        map[r.id] = r;
      }
      setTestResults(map);
      const reachableCount = results.filter((r) => r.reachable).length;
      notify(
        'info',
        `Verified ${reachableCount} live stock media provider(s). Video generation always continues with Sharp graphics fallback.`
      );
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Media provider verification failed.');
    } finally {
      setTestingProviders(false);
    }
  };

  const copyTextValue = async (value: string, label: string) => {
    await navigator.clipboard.writeText(value);
    notify('info', `${label} copied to clipboard.`);
  };

  const activeCallbackUrl =
    serverConfig?.oauthCallbackUrl || `${window.location.origin}/auth/youtube/callback`;
  const sharedCallbackUrl = activeCallbackUrl.includes('ais-dev-')
    ? activeCallbackUrl.replace('ais-dev-', 'ais-pre-')
    : null;

  const copyCallback = async () => {
    await copyTextValue(activeCallbackUrl, 'OAuth Redirect URI');
  };

  const stockProviderSummary = () => {
    const activeStock = mediaProviders.filter((p) => p.id !== 'sharp-original' && p.available);
    if (activeStock.length === 0) return 'Sharp Graphics Only';
    return `${activeStock.map((p) => p.name.split(' ')[0]).join(', ')} + Sharp`;
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-white/[0.08] pb-5">
        <h2 className="text-xl font-display font-bold text-white">Workspace Settings</h2>
        <p className="text-xs text-zinc-400 mt-1">
          Configure studio defaults, manage your multi-provider stock media waterfall, and inspect server-side Gemini, FFmpeg, Firebase, and YouTube integrations.
        </p>
      </div>

      {/* Stock Media Providers Panel (Pixabay Primary + Unsplash Fallback) */}
      <section className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
          <div className="space-y-1">
            <h3 className="text-sm font-display font-semibold text-white">
              Stock Media Providers (Pixabay &amp; Unsplash)
            </h3>
            <p className="text-xs text-zinc-400">
              Pixabay is the primary provider for stock images and videos; Unsplash serves as the fallback photo provider. Video rendering continues smoothly via the built-in Sharp compositor even when neither key is set.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleVerifyProviders()}
            disabled={testingProviders}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-white/[0.08] hover:bg-white/[0.14] disabled:opacity-50 text-white rounded-lg whitespace-nowrap shrink-0"
          >
            {testingProviders ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            {testingProviders ? 'Verifying...' : 'Verify Live Connections'}
          </button>
        </div>

        <div className="divide-y divide-white/[0.06]">
          {mediaProviders.map((provider) => {
            const stockIdx = providerOrder.indexOf(provider.id as StockMediaProviderId);
            const isStock = stockIdx !== -1;
            const liveTest = testResults[provider.id];

            const statusColor =
              provider.status === 'connected' || provider.status === 'ready_builtin'
                ? 'text-emerald-400'
                : 'text-amber-400';

            const statusLabel =
              provider.status === 'connected'
                ? 'Connected (Server Key)'
                : provider.status === 'ready_builtin'
                ? 'Built-In Fallback'
                : 'Not Configured';

            return (
              <div
                key={provider.id}
                className="py-3.5 first:pt-0 last:pb-0 flex flex-col md:flex-row md:items-center justify-between gap-3"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <span className="font-mono text-xs tabular-nums text-zinc-500 mt-0.5 shrink-0">
                    #{provider.priority}
                  </span>
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-white">{provider.name}</span>
                      {provider.envVar && (
                        <code className="text-[11px] font-mono text-zinc-500">
                          {provider.envVar}
                        </code>
                      )}
                    </div>
                    <p className="text-[11px] text-zinc-400 leading-relaxed">{provider.note}</p>
                    {liveTest && (
                      <div
                        className={`text-[11px] font-mono flex items-center gap-1.5 ${
                          liveTest.reachable
                            ? 'text-emerald-400'
                            : liveTest.configured
                            ? 'text-amber-400'
                            : 'text-zinc-500'
                        }`}
                      >
                        {liveTest.reachable && <CheckCircle2 className="w-3 h-3 shrink-0" />}
                        <span>{liveTest.message}</span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between md:justify-end gap-3 shrink-0">
                  <span className={`text-[11px] font-mono whitespace-nowrap ${statusColor}`}>
                    {statusLabel}
                  </span>

                  {isStock && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={stockIdx === 0 || savingOrder}
                        onClick={() => void moveProvider(stockIdx, -1)}
                        className="p-1.5 rounded bg-white/[0.05] hover:bg-white/[0.12] disabled:opacity-30 text-zinc-300"
                        title="Increase priority"
                        aria-label={`Move ${provider.name} up`}
                      >
                        <ArrowUp className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={stockIdx === providerOrder.length - 1 || savingOrder}
                        onClick={() => void moveProvider(stockIdx, 1)}
                        className="p-1.5 rounded bg-white/[0.05] hover:bg-white/[0.12] disabled:opacity-30 text-zinc-300"
                        title="Decrease priority"
                        aria-label={`Move ${provider.name} down`}
                      >
                        <ArrowDown className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <p className="text-[11px] text-zinc-500 pt-1">
          Stock provider keys (<code className="text-zinc-300">PIXABAY_API_KEY</code> for images &amp; videos,{' '}
          <code className="text-zinc-300">UNSPLASH_ACCESS_KEY</code> for photos only) are read strictly server-side from environment secrets and are never exposed to the browser.
        </p>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Studio Preferences Form */}
        <form
          onSubmit={handleSavePreferences}
          className="lg:col-span-7 bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-5"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-display font-semibold text-white">Default Production &amp; Automation Preferences</h3>
            {!user && (
              <button
                type="button"
                onClick={() => void loginWithGoogle()}
                className="text-xs text-rose-400 hover:text-rose-300"
              >
                Sign in to save
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs text-zinc-400">Creator Display Name</label>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full h-9 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-xs text-white"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs text-zinc-400">Default Language</label>
              <select
                value={defaultLanguage}
                onChange={(e) => setDefaultLanguage(e.target.value as StudioLanguage)}
                className="w-full h-9 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-xs text-white"
              >
                <option value="English">English</option>
                <option value="Hindi">Hindi (हिन्दी)</option>
                <option value="Marathi">Marathi (मराठी)</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs text-zinc-400">Default Video Format</label>
              <select
                value={defaultFormat}
                onChange={(e) => setDefaultFormat(e.target.value as VideoFormat)}
                className="w-full h-9 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-xs text-white"
              >
                <option value="16:9">16:9 Landscape</option>
                <option value="9:16">9:16 Vertical Shorts</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs text-zinc-400">Default Upload Privacy</label>
              <select
                value={defaultPrivacy}
                onChange={(e) => setDefaultPrivacy(e.target.value as PrivacyStatus)}
                className="w-full h-9 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-xs text-white"
              >
                <option value="private">Private</option>
                <option value="unlisted">Unlisted</option>
                <option value="public">Public</option>
              </select>
            </div>
            <div className="sm:col-span-2 space-y-1.5">
              <label className="block text-xs text-zinc-400">Default YouTube Category</label>
              <select
                value={defaultCategory}
                onChange={(e) => setDefaultCategory(e.target.value)}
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

          <div className="space-y-3 pt-2 border-t border-white/[0.06]">
            <label className="flex items-start gap-2.5 text-xs text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={requirePublishApproval}
                onChange={(e) => setRequirePublishApproval(e.target.checked)}
                className="mt-0.5 accent-[#E11D48]"
              />
              <span>Require explicit creator approval before any video uploads to YouTube (Recommended)</span>
            </label>
            <label className="flex items-start gap-2.5 text-xs text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={autoSaveOutputs}
                onChange={(e) => setAutoSaveOutputs(e.target.checked)}
                className="mt-0.5 accent-[#E11D48]"
              />
              <span>Automatically save AI research reports and studio projects to Firestore</span>
            </label>
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={saving || !user}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[#E11D48] hover:bg-[#BE123C] disabled:opacity-45 text-white rounded-lg"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Saving...' : 'Save Preferences'}
            </button>
          </div>
        </form>

        {/* Server Integrations & Usage Tracking */}
        <div className="lg:col-span-5 space-y-6">
          <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-4">
            <h3 className="text-sm font-display font-semibold text-white">External Providers &amp; Readiness Matrix</h3>
            <div className="divide-y divide-white/[0.06] text-xs">
              <div className="py-2.5 flex justify-between gap-2">
                <span className="text-zinc-400">Gemini API (Server-Side)</span>
                <span className={serverConfig?.geminiConfigured ? 'text-emerald-400 font-mono' : 'text-amber-400 font-mono'}>
                  {serverConfig?.geminiConfigured ? 'Configured' : 'Set in Secrets'}
                </span>
              </div>
              <div className="py-2.5 flex justify-between gap-2">
                <span className="text-zinc-400">Active Free-Tier Models</span>
                <span className="text-zinc-200 font-mono text-[11px]">
                  {serverConfig?.geminiTextModel || 'gemini-4-hydrogen'} · TTS
                </span>
              </div>
              <div className="py-2.5 flex justify-between gap-2">
                <span className="text-zinc-400">FFmpeg Media Engine</span>
                <span className={serverConfig?.ffmpegAvailable ? 'text-emerald-400 font-mono' : 'text-rose-400 font-mono'}>
                  {serverConfig?.ffmpegAvailable ? 'Installed' : 'Unavailable'}
                </span>
              </div>
              <div className="py-2.5 flex justify-between gap-2">
                <span className="text-zinc-400">Active Visual Media Engine</span>
                <span className="text-emerald-400 font-mono text-right">{stockProviderSummary()}</span>
              </div>
              <div className="py-2.5 flex justify-between gap-2">
                <span className="text-zinc-400">Autonomous Background Worker</span>
                <span className={serverConfig?.workerRunning ? 'text-emerald-400 font-mono' : 'text-amber-400 font-mono'}>
                  {serverConfig?.workerRunning ? 'Running' : 'Stopped'}
                </span>
              </div>
              <div className="py-2.5 flex justify-between gap-2">
                <span className="text-zinc-400">Firebase Project</span>
                <span className="text-zinc-200 font-mono">{firebaseProjectMeta.projectId}</span>
              </div>
              <div className="py-2.5 flex justify-between gap-2">
                <span className="text-zinc-400">YouTube OAuth 2.0</span>
                <span className={ytChannel ? 'text-emerald-400 font-mono' : serverConfig?.youtubeOAuthConfigured ? 'text-sky-400 font-mono' : 'text-amber-400 font-mono'}>
                  {ytChannel ? 'Connected' : serverConfig?.youtubeOAuthConfigured ? 'Ready' : 'Needs Credentials'}
                </span>
              </div>
            </div>

            <div className="pt-2 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[11px] text-zinc-500">YouTube OAuth Authorized Redirect URI</div>
                <button
                  type="button"
                  onClick={() => setShowDeployGuide(true)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-400 hover:text-sky-300 whitespace-nowrap"
                >
                  <BookOpen className="w-3 h-3" />
                  Deployment Guide
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 bg-[#0A0B0E] border border-white/[0.08] rounded-lg px-3 py-2">
                <code className="text-[11px] text-sky-300 truncate">{activeCallbackUrl}</code>
                <button
                  type="button"
                  onClick={() => void copyCallback()}
                  className="text-zinc-400 hover:text-white shrink-0"
                  aria-label="Copy OAuth Redirect URI"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="pt-1 flex flex-col gap-2">
              {ytChannel ? (
                <button
                  type="button"
                  onClick={() => void disconnectYouTube()}
                  className="w-full h-9 text-xs font-medium bg-rose-950/40 hover:bg-rose-900/50 border border-rose-500/30 text-rose-200 rounded-lg"
                >
                  Disconnect {ytChannel.title}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void connectYouTube()}
                  disabled={!serverConfig?.youtubeOAuthConfigured}
                  className="w-full h-9 inline-flex items-center justify-center gap-2 text-xs font-medium bg-white/[0.08] hover:bg-white/[0.14] disabled:opacity-45 text-white rounded-lg"
                >
                  <Tv className="w-3.5 h-3.5" />
                  Connect YouTube Account
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowDeployGuide(true)}
                className="w-full h-9 inline-flex items-center justify-center gap-2 text-xs font-medium bg-[#0A0B0E] hover:bg-white/[0.06] border border-white/[0.1] text-zinc-200 rounded-lg"
              >
                <BookOpen className="w-3.5 h-3.5 text-sky-400" />
                Open GCP OAuth Deployment Guide
              </button>
            </div>
          </div>

          {/* Usage Tracking */}
          <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-display font-semibold text-white">Usage Tracking (Persisted)</h3>
            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="bg-[#0A0B0E] border border-white/[0.06] rounded-lg p-3">
                <div className="text-lg font-mono font-semibold tabular-nums text-white">
                  {settings?.geminiCallsCount ?? 0}
                </div>
                <div className="text-[11px] text-zinc-500 mt-0.5">Gemini Calls</div>
              </div>
              <div className="bg-[#0A0B0E] border border-white/[0.06] rounded-lg p-3">
                <div className="text-lg font-mono font-semibold tabular-nums text-white">
                  {settings?.audioGeneratedCount ?? 0}
                </div>
                <div className="text-[11px] text-zinc-500 mt-0.5">TTS Voices</div>
              </div>
              <div className="bg-[#0A0B0E] border border-white/[0.06] rounded-lg p-3">
                <div className="text-lg font-mono font-semibold tabular-nums text-white">
                  {settings?.videosRenderedCount ?? 0}
                </div>
                <div className="text-[11px] text-zinc-500 mt-0.5">MP4 Renders</div>
              </div>
            </div>
            <p className="text-[11px] text-zinc-500">
              API secrets are managed strictly on the server via environment variables and are never exposed to the browser.
            </p>
          </div>
        </div>
      </div>

      {/* GCP OAuth & Production Deployment Guide Modal */}
      {showDeployGuide && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="oauth-deploy-guide-title"
          onClick={() => setShowDeployGuide(false)}
        >
          <div
            className="w-full max-w-2xl max-h-[88vh] overflow-y-auto bg-[#111318] border border-white/[0.12] rounded-xl shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 z-10 flex items-center justify-between gap-4 px-5 py-4 bg-[#111318] border-b border-white/[0.08]">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="w-4 h-4 text-sky-400 shrink-0" />
                <div>
                  <h3 id="oauth-deploy-guide-title" className="text-sm font-display font-semibold text-white">
                    Google Cloud Platform OAuth Deployment Guide
                  </h3>
                  <p className="text-[11px] text-zinc-400">
                    Prevent <code className="text-rose-300">access_denied</code> and{' '}
                    <code className="text-rose-300">400: redirect_uri_mismatch</code> in preview and production.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowDeployGuide(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08]"
                aria-label="Close Deployment Guide"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-5 text-xs text-zinc-300">
              {/* Step 1: Authorized Redirect URIs */}
              <div className="space-y-2.5">
                <div className="font-semibold text-white">
                  1. Register Exact Authorized Redirect URIs (Fixes 400: redirect_uri_mismatch)
                </div>
                <p className="text-zinc-400 leading-relaxed">
                  Open <strong>Google Cloud Console → APIs &amp; Services → Credentials</strong>, click your{' '}
                  <strong>OAuth 2.0 Web Application Client ID</strong>, and add every exact callback URL below
                  (no trailing slash):
                </p>
                <div className="space-y-2">
                  <div className="bg-[#0A0B0E] border border-white/[0.08] rounded-lg p-3 space-y-1">
                    <div className="text-[11px] text-zinc-500">Active Environment Callback URI</div>
                    <div className="flex items-center justify-between gap-2">
                      <code className="text-[11px] text-sky-300 break-all">{activeCallbackUrl}</code>
                      <button
                        type="button"
                        onClick={() => void copyTextValue(activeCallbackUrl, 'Active Redirect URI')}
                        className="px-2 py-1 text-[11px] bg-white/[0.07] hover:bg-white/[0.14] text-white rounded inline-flex items-center gap-1 shrink-0"
                      >
                        <Copy className="w-3 h-3" /> Copy
                      </button>
                    </div>
                  </div>
                  {sharedCallbackUrl && (
                    <div className="bg-[#0A0B0E] border border-white/[0.08] rounded-lg p-3 space-y-1">
                      <div className="text-[11px] text-zinc-500">Shared / Production App Callback URI</div>
                      <div className="flex items-center justify-between gap-2">
                        <code className="text-[11px] text-emerald-300 break-all">{sharedCallbackUrl}</code>
                        <button
                          type="button"
                          onClick={() => void copyTextValue(sharedCallbackUrl, 'Shared Redirect URI')}
                          className="px-2 py-1 text-[11px] bg-white/[0.07] hover:bg-white/[0.14] text-white rounded inline-flex items-center gap-1 shrink-0"
                        >
                          <Copy className="w-3 h-3" /> Copy
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Step 2: OAuth Consent Screen & Test Users */}
              <div className="space-y-2 border-t border-white/[0.08] pt-4">
                <div className="font-semibold text-white">
                  2. Configure OAuth Consent Screen &amp; Test Users (Fixes access_denied)
                </div>
                <ol className="list-decimal list-inside space-y-1.5 text-zinc-400 leading-relaxed">
                  <li>
                    Go to <strong>Google Cloud Console → APIs &amp; Services → OAuth consent screen → Audience</strong>.
                  </li>
                  <li>
                    Set User Type to <strong>External</strong>. While Publishing status is <strong>Testing</strong>,
                    click <strong>+ Add Users</strong> and add the exact Google email address that owns your YouTube
                    channel{user?.email ? ` (${user.email})` : ''}, then click <strong>Save</strong>.
                  </li>
                  <li>
                    Under <strong>Data Access → Scopes</strong>, verify these four official YouTube scopes are listed:
                    <div className="mt-1.5 flex flex-wrap gap-1.5 font-mono text-[10px] text-zinc-300">
                      <code className="px-2 py-0.5 bg-[#0A0B0E] border border-white/[0.08] rounded">youtube.readonly</code>
                      <code className="px-2 py-0.5 bg-[#0A0B0E] border border-white/[0.08] rounded">youtube.upload</code>
                      <code className="px-2 py-0.5 bg-[#0A0B0E] border border-white/[0.08] rounded">youtube.force-ssl</code>
                      <code className="px-2 py-0.5 bg-[#0A0B0E] border border-white/[0.08] rounded">yt-analytics.readonly</code>
                    </div>
                  </li>
                  <li>
                    For public multi-creator production launch (and unrestricted public video uploads without YouTube
                    API audit lock), complete official <strong>Google OAuth App Verification</strong> and YouTube API
                    Services compliance audit in Google Cloud Console.
                  </li>
                </ol>
              </div>

              {/* Step 3: APIs & Server Secrets */}
              <div className="space-y-2 border-t border-white/[0.08] pt-4">
                <div className="font-semibold text-white">
                  3. Required Google APIs &amp; Server Environment Secrets
                </div>
                <ul className="list-disc list-inside space-y-1 text-zinc-400 leading-relaxed">
                  <li>
                    Enable <strong>YouTube Data API v3</strong> and <strong>YouTube Analytics API</strong> in{' '}
                    <strong>APIs &amp; Services → Library</strong>.
                  </li>
                  <li>
                    Keep secrets strictly server-side: <code className="text-zinc-200">GEMINI_API_KEY</code>,{' '}
                    <code className="text-zinc-200">YOUTUBE_CLIENT_ID</code>,{' '}
                    <code className="text-zinc-200">YOUTUBE_CLIENT_SECRET</code>,{' '}
                    <code className="text-zinc-200">TOKEN_ENCRYPTION_KEY</code>, and optional stock media keys{' '}
                    <code className="text-zinc-200">PIXABAY_API_KEY</code> (images &amp; videos) and{' '}
                    <code className="text-zinc-200">UNSPLASH_ACCESS_KEY</code> (photos).
                  </li>
                  <li>
                    Wait ~60 seconds after saving Redirect URIs or Test Users in Google Cloud Console before retrying{' '}
                    <strong>Connect YouTube Account</strong>.
                  </li>
                </ul>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-white/[0.08] flex items-center justify-end gap-2 bg-[#0D0F14]">
              <button
                type="button"
                onClick={() => setShowDeployGuide(false)}
                className="px-4 py-2 text-xs font-medium bg-[#E11D48] hover:bg-[#BE123C] text-white rounded-lg"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
