import React, { useState } from 'react';
import { ArrowRight, ExternalLink, Loader2, Search, Trash2 } from 'lucide-react';
import { useStudio } from '../../context/StudioContext';
import { apiResearchContent } from '../../lib/apiClient';
import { deleteResearchReport, saveResearchReport } from '../../lib/firestoreService';
import { ResearchResult, StudioLanguage, VideoFormat } from '../../types/studio';

export function ContentResearchView() {
  const { user, settings, reports, updateDraft, setActiveModule, notify, logActivity, trackUsage } =
    useStudio();

  const [niche, setNiche] = useState('');
  const [focusQuery, setFocusQuery] = useState('');
  const [language, setLanguage] = useState<StudioLanguage>(settings?.defaultLanguage || 'English');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ResearchResult | null>(null);

  const handleResearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!niche.trim()) {
      setError('Enter a niche or topic to analyze.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await apiResearchContent({
        niche: niche.trim(),
        language,
        focusQuery: focusQuery.trim(),
      });
      setResult(data);
      updateDraft({ niche: data.niche, language });
      void trackUsage('geminiCallsCount');

      if (user && settings?.autoSaveOutputs !== false) {
        await saveResearchReport(user.uid, {
          niche: data.niche,
          summary: data.summary,
          competitionLevel: data.competitionLevel,
          keywords: data.keywords.map((k) => k.keyword),
          suggestedTitles: data.suggestedTitles,
        });
        await logActivity('Content Research', `Researched niche: ${data.niche}`, 'success', `${data.videoIdeas.length} ideas · ${data.keywords.length} keywords`);
      }
      notify('success', 'Trending YouTube research complete.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Research request failed.';
      setError(msg);
      notify('error', msg);
    } finally {
      setLoading(false);
    }
  };

  const sendIdeaToScript = (title: string, format: VideoFormat = '16:9') => {
    updateDraft({
      niche: result?.niche || niche,
      topic: title,
      language,
      format,
    });
    setActiveModule('script');
    notify('info', 'Topic loaded into AI Script Generator.');
  };

  const handleDeleteReport = async (id: string) => {
    try {
      await deleteResearchReport(id);
      notify('info', 'Saved research report deleted.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-white/[0.08] pb-5">
        <h2 className="text-xl font-display font-bold text-white">AI Content Research</h2>
        <p className="text-xs text-zinc-400 mt-1">
          Live Google Search grounded YouTube topic discovery, niche competition analysis, high-intent keywords, and clickable title generation.
        </p>
      </div>

      {/* Research Input Bar */}
      <form
        onSubmit={handleResearch}
        className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 grid grid-cols-1 md:grid-cols-12 gap-4 items-end"
      >
        <div className="md:col-span-4 space-y-1.5">
          <label className="block text-xs font-medium text-zinc-300">Target Niche / Channel Topic</label>
          <input
            type="text"
            value={niche}
            onChange={(e) => setNiche(e.target.value)}
            placeholder="e.g. Personal Finance in India, AI Coding Tools, Electric Vehicles"
            className="w-full h-10 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-[#E11D48]"
          />
        </div>

        <div className="md:col-span-4 space-y-1.5">
          <label className="block text-xs font-medium text-zinc-300">Focus Angle (Optional)</label>
          <input
            type="text"
            value={focusQuery}
            onChange={(e) => setFocusQuery(e.target.value)}
            placeholder="e.g. Shorts ideas for beginners, 2026 product launches"
            className="w-full h-10 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-[#E11D48]"
          />
        </div>

        <div className="md:col-span-2 space-y-1.5">
          <label className="block text-xs font-medium text-zinc-300">Language</label>
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value as StudioLanguage)}
            className="w-full h-10 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-sm text-white focus:outline-none focus:border-[#E11D48]"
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
            className="w-full h-10 px-4 inline-flex items-center justify-center gap-2 bg-[#E11D48] hover:bg-[#BE123C] disabled:opacity-50 text-white text-xs font-medium rounded-lg transition-colors whitespace-nowrap"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            {loading ? 'Analyzing...' : 'Research Niche'}
          </button>
        </div>
      </form>

      {error && (
        <div className="bg-rose-950/30 border border-rose-500/30 rounded-lg px-4 py-3 text-xs text-rose-300">
          {error}
        </div>
      )}

      {/* Active Research Results */}
      {result && (
        <div className="space-y-6">
          {/* Executive Summary + Competition */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-display font-semibold text-white">Niche Brief · {result.niche}</h3>
                <span className="text-xs text-zinc-400">{result.language}</span>
              </div>
              <p className="text-sm text-zinc-300 leading-relaxed">{result.summary}</p>
              {result.sources.length > 0 && (
                <div className="pt-3 border-t border-white/[0.06] space-y-1.5">
                  <div className="text-[11px] font-medium text-zinc-500">Live Grounding Sources</div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    {result.sources.map((src, i) => (
                      <a
                        key={i}
                        href={src.uri}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-white underline decoration-white/20"
                      >
                        <span className="truncate max-w-[220px]">{src.title || src.uri}</span>
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-display font-semibold text-white">Competition Analysis</h3>
                <span
                  className={`text-xs font-mono font-medium ${
                    result.competitionLevel === 'Low'
                      ? 'text-emerald-400'
                      : result.competitionLevel === 'High'
                      ? 'text-rose-400'
                      : 'text-amber-400'
                  }`}
                >
                  {result.competitionLevel} Competition
                </span>
              </div>
              <p className="text-xs text-zinc-400 leading-relaxed">{result.competitionAnalysis}</p>
            </div>
          </div>

          {/* Trending Topics & Video Ideas */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-4">
              <h3 className="text-sm font-display font-semibold text-white">Trending YouTube Topics</h3>
              <div className="divide-y divide-white/[0.06]">
                {result.trendingTopics.map((item, idx) => (
                  <div key={idx} className="py-3 first:pt-0 last:pb-0 space-y-1">
                    <div className="flex items-start justify-between gap-3">
                      <span className="text-sm font-medium text-zinc-100">{item.topic}</span>
                      <button
                        onClick={() => sendIdeaToScript(item.topic)}
                        className="text-xs text-rose-400 hover:text-rose-300 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                      >
                        Script <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>
                    <div className="text-xs text-zinc-500">
                      {item.trendMomentum} · {item.searchIntent}
                    </div>
                    <p className="text-xs text-zinc-400">{item.angle}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-4">
              <h3 className="text-sm font-display font-semibold text-white">High-Retention Video Ideas</h3>
              <div className="divide-y divide-white/[0.06]">
                {result.videoIdeas.map((idea, idx) => (
                  <div key={idx} className="py-3 first:pt-0 last:pb-0 space-y-1">
                    <div className="flex items-start justify-between gap-3">
                      <span className="text-sm font-medium text-zinc-100">{idea.title}</span>
                      <button
                        onClick={() => sendIdeaToScript(idea.title, idea.format === '9:16' ? '9:16' : '16:9')}
                        className="text-xs text-rose-400 hover:text-rose-300 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                      >
                        Use Idea <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>
                    <div className="text-xs text-zinc-500 font-mono">
                      Format: {idea.format === '9:16' ? '9:16 Shorts' : '16:9 Landscape'}
                    </div>
                    <p className="text-xs text-zinc-400">Hook: {idea.hookAngle}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Keywords Table + Suggested Titles */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-4">
              <h3 className="text-sm font-display font-semibold text-white">Keyword Opportunities</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-[11px] text-zinc-500">
                      <th className="py-2 pr-3 font-medium">Keyword</th>
                      <th className="py-2 pr-3 font-medium">Intent</th>
                      <th className="py-2 text-right font-medium">Competition</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06] text-xs">
                    {result.keywords.map((kw, i) => (
                      <tr key={i}>
                        <td className="py-2 pr-3 text-zinc-200 font-medium">{kw.keyword}</td>
                        <td className="py-2 pr-3 text-zinc-400">{kw.intent}</td>
                        <td
                          className={`py-2 text-right font-mono ${
                            kw.competition === 'Low'
                              ? 'text-emerald-400'
                              : kw.competition === 'High'
                              ? 'text-rose-400'
                              : 'text-amber-400'
                          }`}
                        >
                          {kw.competition}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-4">
              <h3 className="text-sm font-display font-semibold text-white">Suggested Video Titles</h3>
              <div className="divide-y divide-white/[0.06]">
                {result.suggestedTitles.map((t, i) => (
                  <div key={i} className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                    <span className="text-xs text-zinc-200">{t}</span>
                    <button
                      onClick={() => sendIdeaToScript(t)}
                      className="text-xs text-zinc-400 hover:text-white whitespace-nowrap shrink-0"
                    >
                      Draft Script
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Saved Research Reports in Firestore */}
      <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-display font-semibold text-white">Saved Research History</h3>
          <span className="text-xs font-mono tabular-nums text-zinc-500">{reports.length} saved</span>
        </div>
        {reports.length === 0 ? (
          <p className="text-xs text-zinc-500">
            {user
              ? 'Run your first niche analysis above to save structured research reports to Firestore.'
              : 'Sign in with Google to save and revisit your research reports across sessions.'}
          </p>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {reports.map((rep) => (
              <div key={rep.id} className="py-3 first:pt-0 last:pb-0 flex items-start justify-between gap-4">
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 text-sm font-medium text-white">
                    <span>{rep.niche}</span>
                    <span className="text-zinc-600">·</span>
                    <span className="text-xs font-mono text-zinc-400">{rep.competitionLevel} competition</span>
                  </div>
                  <p className="text-xs text-zinc-400 line-clamp-2">{rep.summary}</p>
                  <div className="text-[11px] text-zinc-500 truncate">
                    Keywords: {rep.keywords.slice(0, 6).join(' · ')}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {rep.suggestedTitles[0] && (
                    <button
                      onClick={() => sendIdeaToScript(rep.suggestedTitles[0])}
                      className="px-2.5 py-1.5 text-xs text-zinc-300 hover:text-white bg-white/[0.05] hover:bg-white/[0.1] rounded-md whitespace-nowrap"
                    >
                      Script Top Title
                    </button>
                  )}
                  <button
                    onClick={() => void handleDeleteReport(rep.id)}
                    className="p-1.5 text-zinc-500 hover:text-rose-400 rounded-md"
                    aria-label="Delete report"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
