import React, { useEffect, useState } from 'react';
import { Copy, FileText, Film, Loader2, Mic, Save, Tag } from 'lucide-react';
import { useStudio } from '../../context/StudioContext';
import { apiGenerateScript } from '../../lib/apiClient';
import { saveStudioProject } from '../../lib/firestoreService';
import { ScriptResult, StudioLanguage, VideoFormat } from '../../types/studio';

const DURATION_OPTIONS = [
  '45 seconds (YouTube Short)',
  '3 minutes',
  '5 minutes',
  '8-10 minutes',
  '15 minutes (Deep Dive)',
];

const STYLE_OPTIONS = [
  'Documentary Explainer',
  'Fast-Paced Storytelling',
  'Tech Review & Breakdown',
  'Educational Tutorial',
  'Listicle / Top Insights',
  'News & Trend Analysis',
];

export function ScriptGeneratorView() {
  const {
    user,
    settings,
    draft,
    updateDraft,
    setActiveModule,
    notify,
    logActivity,
    trackUsage,
  } = useStudio();

  const [topic, setTopic] = useState(draft.topic || '');
  const [niche, setNiche] = useState(draft.niche || '');
  const [language, setLanguage] = useState<StudioLanguage>(draft.language || settings?.defaultLanguage || 'English');
  const [format, setFormat] = useState<VideoFormat>(draft.format || settings?.defaultFormat || '16:9');
  const [durationLabel, setDurationLabel] = useState('5 minutes');
  const [style, setStyle] = useState('Documentary Explainer');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [script, setScript] = useState<ScriptResult | null>(draft.script);

  useEffect(() => {
    if (draft.topic && draft.topic !== topic) setTopic(draft.topic);
    if (draft.niche && draft.niche !== niche) setNiche(draft.niche);
    if (draft.script && !script) setScript(draft.script);
  }, [draft.topic, draft.niche, draft.script]);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topic.trim()) {
      setError('Enter a video topic or title first.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const generated = await apiGenerateScript({
        topic: topic.trim(),
        niche: niche.trim(),
        language,
        durationLabel,
        style,
        format,
      });
      setScript(generated);
      updateDraft({
        topic: generated.title || topic.trim(),
        niche: niche.trim(),
        language,
        format,
        script: generated,
      });
      void trackUsage('geminiCallsCount');
      await logActivity(
        'Script Generator',
        `Generated ${language} script`,
        'success',
        `${generated.title} (${generated.scenes.length} scenes)`
      );
      notify('success', 'Complete scene-by-scene script generated.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Script generation failed.';
      setError(msg);
      notify('error', msg);
    } finally {
      setLoading(false);
    }
  };

  const handleSceneChange = (index: number, field: 'narration' | 'visualCue' | 'onScreenText', value: string) => {
    if (!script) return;
    const nextScenes = script.scenes.map((sc, i) => (i === index ? { ...sc, [field]: value } : sc));
    const fullNarration = [
      script.hook,
      script.introduction,
      ...nextScenes.map((s) => s.narration),
      script.outroCta,
    ]
      .filter(Boolean)
      .join('\n\n');
    const updated = { ...script, scenes: nextScenes, fullNarration };
    setScript(updated);
    updateDraft({ script: updated });
  };

  const handleSaveProject = async () => {
    if (!script) return;
    if (!user) {
      notify('error', 'Sign in with Google to save projects to Firestore.');
      return;
    }
    setSaving(true);
    try {
      await saveStudioProject(user.uid, {
        title: script.title || topic,
        niche,
        language,
        format,
        status: 'scripted',
        scriptText: script.fullNarration,
        hook: script.hook,
        seoTitle: draft.seo?.titles?.[0] || script.title || '',
        seoDescription: draft.seo?.description || '',
        tags: draft.seo?.tags || [],
        hashtags: draft.seo?.hashtags || [],
      });
      await logActivity('Script Generator', 'Saved project to Firestore', 'success', script.title);
      notify('success', 'Script project saved to Firestore.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save project.');
    } finally {
      setSaving(false);
    }
  };

  const copyFullScript = async () => {
    if (!script) return;
    try {
      await navigator.clipboard.writeText(script.fullNarration);
      notify('info', 'Full narration script copied to clipboard.');
    } catch {
      notify('error', 'Clipboard access was blocked by the browser. Select and copy the script manually.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-white/[0.08] pb-5">
        <h2 className="text-xl font-display font-bold text-white">AI Script Generator</h2>
        <p className="text-xs text-zinc-400 mt-1">
          Generate hooks, introductions, scene-by-scene narration, and original visual cues in English, Hindi, or Marathi.
        </p>
      </div>

      <form
        onSubmit={handleGenerate}
        className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-4"
      >
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
          <div className="md:col-span-6 space-y-1.5">
            <label className="block text-xs font-medium text-zinc-300">Video Topic / Working Title</label>
            <input
              type="text"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="e.g. How UPI Transformed Digital Payments Across India"
              className="w-full h-10 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-[#E11D48]"
            />
          </div>
          <div className="md:col-span-3 space-y-1.5">
            <label className="block text-xs font-medium text-zinc-300">Niche</label>
            <input
              type="text"
              value={niche}
              onChange={(e) => setNiche(e.target.value)}
              placeholder="e.g. FinTech & Economy"
              className="w-full h-10 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-[#E11D48]"
            />
          </div>
          <div className="md:col-span-3 space-y-1.5">
            <label className="block text-xs font-medium text-zinc-300">Language</label>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value as StudioLanguage)}
              className="w-full h-10 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-sm text-white focus:outline-none focus:border-[#E11D48]"
            >
              <option value="English">English</option>
              <option value="Hindi">Hindi (हिन्दी)</option>
              <option value="Marathi">Marathi (मराठी)</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          <div className="md:col-span-3 space-y-1.5">
            <label className="block text-xs font-medium text-zinc-300">Target Duration</label>
            <select
              value={durationLabel}
              onChange={(e) => setDurationLabel(e.target.value)}
              className="w-full h-10 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-sm text-white focus:outline-none focus:border-[#E11D48]"
            >
              {DURATION_OPTIONS.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-4 space-y-1.5">
            <label className="block text-xs font-medium text-zinc-300">Content Style</label>
            <select
              value={style}
              onChange={(e) => setStyle(e.target.value)}
              className="w-full h-10 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-sm text-white focus:outline-none focus:border-[#E11D48]"
            >
              {STYLE_OPTIONS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-2 space-y-1.5">
            <label className="block text-xs font-medium text-zinc-300">Video Format</label>
            <select
              value={format}
              onChange={(e) => setFormat(e.target.value as VideoFormat)}
              className="w-full h-10 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-sm text-white focus:outline-none focus:border-[#E11D48]"
            >
              <option value="16:9">16:9 Landscape</option>
              <option value="9:16">9:16 Shorts</option>
            </select>
          </div>
          <div className="md:col-span-3">
            <button
              type="submit"
              disabled={loading}
              className="w-full h-10 px-4 inline-flex items-center justify-center gap-2 bg-[#E11D48] hover:bg-[#BE123C] disabled:opacity-50 text-white text-xs font-medium rounded-lg transition-colors whitespace-nowrap"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
              {loading ? 'Writing Script...' : 'Generate Script'}
            </button>
          </div>
        </div>
      </form>

      {error && (
        <div className="bg-rose-950/30 border border-rose-500/30 rounded-lg px-4 py-3 text-xs text-rose-300">
          {error}
        </div>
      )}

      {script && (
        <div className="space-y-6">
          {/* Action Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-[#111318] border border-white/[0.08] rounded-xl px-5 py-3.5">
            <div className="min-w-0">
              <h3 className="text-sm font-display font-semibold text-white truncate">{script.title}</h3>
              <p className="text-xs text-zinc-500">
                {script.language} · {script.durationLabel} · {script.style} · {script.scenes.length} scenes
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                onClick={() => void copyFullScript()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white/[0.06] hover:bg-white/[0.11] text-zinc-200 rounded-lg whitespace-nowrap"
              >
                <Copy className="w-3.5 h-3.5" />
                Copy Narration
              </button>
              <button
                onClick={() => void handleSaveProject()}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white/[0.06] hover:bg-white/[0.11] text-zinc-200 rounded-lg whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? 'Saving...' : 'Save Project'}
              </button>
              <button
                onClick={() => setActiveModule('voice')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#E11D48] hover:bg-[#BE123C] text-white rounded-lg whitespace-nowrap"
              >
                <Mic className="w-3.5 h-3.5" />
                Generate Voice
              </button>
              <button
                onClick={() => setActiveModule('video')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white/[0.08] hover:bg-white/[0.14] text-white rounded-lg whitespace-nowrap"
              >
                <Film className="w-3.5 h-3.5" />
                Video Creator
              </button>
              <button
                onClick={() => setActiveModule('seo')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white/[0.08] hover:bg-white/[0.14] text-white rounded-lg whitespace-nowrap"
              >
                <Tag className="w-3.5 h-3.5" />
                SEO Pack
              </button>
            </div>
          </div>

          {/* Hook & Intro */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-2">
              <div className="text-xs font-medium text-rose-400">Opening Hook (0:00 – 0:08)</div>
              <p className="text-sm text-zinc-100 leading-relaxed whitespace-pre-wrap">{script.hook}</p>
            </div>
            <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-2">
              <div className="text-xs font-medium text-zinc-400">Introduction</div>
              <p className="text-sm text-zinc-200 leading-relaxed whitespace-pre-wrap">{script.introduction}</p>
            </div>
          </div>

          {/* Scene-by-Scene Editor */}
          <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-4">
            <h3 className="text-sm font-display font-semibold text-white">Scene-by-Scene Production Sheet</h3>
            <div className="divide-y divide-white/[0.08]">
              {script.scenes.map((scene, idx) => (
                <div key={scene.sceneNumber} className="py-4 first:pt-0 last:pb-0 grid grid-cols-1 lg:grid-cols-12 gap-4">
                  <div className="lg:col-span-3 space-y-1">
                    <div className="text-xs font-mono text-zinc-400 tabular-nums">
                      Scene {String(scene.sceneNumber).padStart(2, '0')} · {scene.timestamp} ({scene.durationSec}s)
                    </div>
                    <div className="text-sm font-semibold text-white">{scene.heading}</div>
                    <div className="pt-2 space-y-1">
                      <label className="text-[11px] text-zinc-500 block">On-Screen Headline</label>
                      <input
                        type="text"
                        value={scene.onScreenText}
                        onChange={(e) => handleSceneChange(idx, 'onScreenText', e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-md bg-[#0A0B0E] border border-white/[0.08] text-xs text-zinc-100"
                      />
                    </div>
                  </div>
                  <div className="lg:col-span-5 space-y-1">
                    <label className="text-[11px] text-zinc-500 block">Spoken Narration</label>
                    <textarea
                      rows={4}
                      value={scene.narration}
                      onChange={(e) => handleSceneChange(idx, 'narration', e.target.value)}
                      className="w-full p-2.5 rounded-md bg-[#0A0B0E] border border-white/[0.08] text-xs text-zinc-200 leading-relaxed focus:outline-none focus:border-[#E11D48]"
                    />
                  </div>
                  <div className="lg:col-span-4 space-y-1">
                    <label className="text-[11px] text-zinc-500 block">Original Visual Direction</label>
                    <textarea
                      rows={4}
                      value={scene.visualCue}
                      onChange={(e) => handleSceneChange(idx, 'visualCue', e.target.value)}
                      className="w-full p-2.5 rounded-md bg-[#0A0B0E] border border-white/[0.08] text-xs text-zinc-400 leading-relaxed focus:outline-none focus:border-[#E11D48]"
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Outro CTA */}
          <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-2">
            <div className="text-xs font-medium text-zinc-400">Outro & Call to Action</div>
            <p className="text-sm text-zinc-200 leading-relaxed">{script.outroCta}</p>
          </div>
        </div>
      )}
    </div>
  );
}
