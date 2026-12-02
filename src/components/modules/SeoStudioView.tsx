import React, { useEffect, useState } from 'react';
import { Copy, Loader2, Tag, UploadCloud } from 'lucide-react';
import { useStudio } from '../../context/StudioContext';
import { apiGenerateSeo } from '../../lib/apiClient';
import { SeoResult, StudioLanguage } from '../../types/studio';

export function SeoStudioView() {
  const { draft, updateDraft, settings, setActiveModule, notify, logActivity, trackUsage } = useStudio();

  const [topic, setTopic] = useState(draft.topic || draft.script?.title || '');
  const [niche, setNiche] = useState(draft.niche || '');
  const [language, setLanguage] = useState<StudioLanguage>(
    draft.language || settings?.defaultLanguage || 'English'
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [seo, setSeo] = useState<SeoResult | null>(draft.seo);

  useEffect(() => {
    if (draft.topic && !topic) setTopic(draft.topic);
    if (draft.seo && !seo) setSeo(draft.seo);
  }, [draft.topic, draft.seo]);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topic.trim()) {
      setError('Enter a video topic or title first.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await apiGenerateSeo({
        topic: topic.trim(),
        niche: niche.trim(),
        language,
        scriptExcerpt: draft.script?.fullNarration?.slice(0, 2000),
      });
      setSeo(res);
      updateDraft({ seo: res, topic: topic.trim(), niche: niche.trim(), language });
      void trackUsage('geminiCallsCount');
      await logActivity('SEO Studio', 'Generated YouTube SEO pack', 'success', `${res.titles.length} titles · ${res.tags.length} tags`);
      notify('success', 'SEO titles, description, tags, and recommendations ready.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'SEO generation failed.';
      setError(msg);
      notify('error', msg);
    } finally {
      setLoading(false);
    }
  };

  const copyText = async (label: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      notify('info', `${label} copied to clipboard.`);
    } catch {
      notify('error', `Clipboard access was blocked. Copy ${label} manually.`);
    }
  };

  const applyToPublishing = () => {
    if (!seo) return;
    updateDraft({ seo, topic: seo.titles[0] || topic });
    setActiveModule('publishing');
    notify('success', 'SEO metadata loaded into Video Publishing.');
  };

  const tagsCharCount = seo ? seo.tags.join(', ').length : 0;

  return (
    <div className="space-y-6">
      <div className="border-b border-white/[0.08] pb-5">
        <h2 className="text-xl font-display font-bold text-white">SEO Studio</h2>
        <p className="text-xs text-zinc-400 mt-1">
          Generate YouTube search-optimized titles, timestamped descriptions, 500-char compliant tags, hashtags, keywords, and thumbnail CTR briefs.
        </p>
      </div>

      <form
        onSubmit={handleGenerate}
        className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 grid grid-cols-1 md:grid-cols-12 gap-4 items-end"
      >
        <div className="md:col-span-5 space-y-1.5">
          <label className="block text-xs font-medium text-zinc-300">Video Topic / Working Title</label>
          <input
            type="text"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder="e.g. Complete Guide to SIP Investing in 2026"
            className="w-full h-10 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-[#E11D48]"
          />
        </div>
        <div className="md:col-span-3 space-y-1.5">
          <label className="block text-xs font-medium text-zinc-300">Niche</label>
          <input
            type="text"
            value={niche}
            onChange={(e) => setNiche(e.target.value)}
            placeholder="e.g. Personal Finance"
            className="w-full h-10 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-[#E11D48]"
          />
        </div>
        <div className="md:col-span-2 space-y-1.5">
          <label className="block text-xs font-medium text-zinc-300">Language</label>
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value as StudioLanguage)}
            className="w-full h-10 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-sm text-white"
          >
            <option value="English">English</option>
            <option value="Hindi">Hindi</option>
            <option value="Marathi">Marathi</option>
          </select>
        </div>
        <div className="md:col-span-2">
          <button
            type="submit"
            disabled={loading}
            className="w-full h-10 px-4 inline-flex items-center justify-center gap-2 bg-[#E11D48] hover:bg-[#BE123C] disabled:opacity-50 text-white text-xs font-medium rounded-lg whitespace-nowrap"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Tag className="w-4 h-4" />}
            {loading ? 'Optimizing...' : 'Generate SEO'}
          </button>
        </div>
      </form>

      {error && (
        <div className="bg-rose-950/30 border border-rose-500/30 rounded-lg px-4 py-3 text-xs text-rose-300">
          {error}
        </div>
      )}

      {seo && (
        <div className="space-y-6">
          <div className="flex justify-end">
            <button
              onClick={applyToPublishing}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[#E11D48] hover:bg-[#BE123C] text-white rounded-lg whitespace-nowrap"
            >
              <UploadCloud className="w-3.5 h-3.5" />
              Apply Metadata to Video Publishing
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Titles */}
            <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-3">
              <h3 className="text-sm font-display font-semibold text-white">Optimized SEO Titles</h3>
              <div className="divide-y divide-white/[0.06]">
                {seo.titles.map((t, i) => (
                  <div key={i} className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm text-zinc-100">{t}</div>
                      <div className="text-[11px] font-mono tabular-nums text-zinc-500">{t.length} / 100 chars</div>
                    </div>
                    <button
                      onClick={() => void copyText('Title', t)}
                      className="p-1.5 text-zinc-400 hover:text-white shrink-0"
                      aria-label="Copy title"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* Tags & Hashtags */}
            <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-display font-semibold text-white">YouTube Tags</h3>
                <div className="flex items-center gap-3">
                  <span
                    className={`text-xs font-mono tabular-nums ${
                      tagsCharCount > 500 ? 'text-rose-400' : 'text-zinc-400'
                    }`}
                  >
                    {tagsCharCount} / 500 chars
                  </span>
                  <button
                    onClick={() => void copyText('Tags', seo.tags.join(', '))}
                    className="text-xs text-rose-400 hover:text-rose-300"
                  >
                    Copy CSV
                  </button>
                </div>
              </div>
              <p className="text-xs text-zinc-300 leading-relaxed bg-[#0A0B0E] border border-white/[0.08] rounded-lg p-3">
                {seo.tags.join(', ')}
              </p>

              <div className="pt-2 border-t border-white/[0.06] space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-semibold text-white">Hashtags</h4>
                  <button
                    onClick={() => void copyText('Hashtags', seo.hashtags.join(' '))}
                    className="text-xs text-zinc-400 hover:text-white"
                  >
                    Copy
                  </button>
                </div>
                <p className="text-xs font-mono text-sky-400">{seo.hashtags.join('  ')}</p>
              </div>
            </div>
          </div>

          {/* Description */}
          <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-display font-semibold text-white">Video Description</h3>
              <button
                onClick={() => void copyText('Description', seo.description)}
                className="inline-flex items-center gap-1.5 text-xs text-zinc-300 hover:text-white"
              >
                <Copy className="w-3.5 h-3.5" />
                Copy Description
              </button>
            </div>
            <textarea
              rows={8}
              value={seo.description}
              onChange={(e) => {
                const updated = { ...seo, description: e.target.value };
                setSeo(updated);
                updateDraft({ seo: updated });
              }}
              className="w-full p-3.5 rounded-lg bg-[#0A0B0E] border border-white/[0.08] text-xs text-zinc-200 leading-relaxed"
            />
          </div>

          {/* Keywords + Thumbnail Recommendations */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-3">
              <h3 className="text-sm font-display font-semibold text-white">Keyword Suggestions</h3>
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-white/[0.08] text-[11px] text-zinc-500">
                    <th className="py-2 pr-3 font-medium">Keyword</th>
                    <th className="py-2 pr-3 font-medium">Intent</th>
                    <th className="py-2 text-right font-medium">Competition</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] text-xs">
                  {seo.keywords.map((kw, i) => (
                    <tr key={i}>
                      <td className="py-2 pr-3 text-zinc-200">{kw.keyword}</td>
                      <td className="py-2 pr-3 text-zinc-400">{kw.searchIntent}</td>
                      <td className="py-2 text-right font-mono text-zinc-300">{kw.competition}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-3">
              <h3 className="text-sm font-display font-semibold text-white">Thumbnail CTR Recommendations</h3>
              <ol className="divide-y divide-white/[0.06] text-xs text-zinc-300">
                {seo.thumbnailRecommendations.map((rec, i) => (
                  <li key={i} className="py-2.5 first:pt-0 last:pb-0 flex gap-3">
                    <span className="font-mono text-zinc-500 tabular-nums">{String(i + 1).padStart(2, '0')}.</span>
                    <span className="leading-relaxed">{rec}</span>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
