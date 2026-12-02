import React, { useEffect, useState } from 'react';
import { Download, Film, Loader2, Mic, Volume2 } from 'lucide-react';
import { useStudio } from '../../context/StudioContext';
import { apiGenerateVoice } from '../../lib/apiClient';
import { StudioLanguage, VoiceResult } from '../../types/studio';

const VOICES = [
  { id: 'Kore', desc: 'Balanced, crisp documentary narrator' },
  { id: 'Puck', desc: 'Energetic, bright creator tone' },
  { id: 'Charon', desc: 'Deep, authoritative analytical voice' },
  { id: 'Fenrir', desc: 'Dramatic, cinematic storyteller' },
  { id: 'Zephyr', desc: 'Warm, conversational explainer' },
];

const DELIVERY_STYLES = [
  'Clear, engaging YouTube documentary narrator',
  'Energetic, fast-paced Shorts creator',
  'Calm, authoritative financial & tech analyst',
  'Warm, friendly educational instructor',
];

export function VoiceGeneratorView() {
  const { draft, updateDraft, settings, setActiveModule, notify, logActivity, trackUsage } = useStudio();

  const [language, setLanguage] = useState<StudioLanguage>(
    draft.language || settings?.defaultLanguage || 'English'
  );
  const [voiceName, setVoiceName] = useState('Kore');
  const [stylePrompt, setStylePrompt] = useState(DELIVERY_STYLES[0]);
  const [text, setText] = useState(draft.script?.fullNarration || '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VoiceResult | null>(draft.voice);

  useEffect(() => {
    if (draft.script?.fullNarration && !text) {
      setText(draft.script.fullNarration);
    }
    if (draft.voice && !result) {
      setResult(draft.voice);
    }
  }, [draft.script, draft.voice]);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) {
      setError('Enter narration text or import from Script Generator.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const voice = await apiGenerateVoice({
        text: text.trim(),
        language,
        voiceName,
        stylePrompt,
      });
      setResult(voice);
      updateDraft({ voice, language });
      void trackUsage('audioGeneratedCount');
      await logActivity(
        'Voice Generator',
        `Generated ${language} voiceover (${voiceName})`,
        'success',
        `${voice.durationEstimateSec}s WAV · ${(voice.sizeBytes / 1024).toFixed(0)} KB`
      );
      notify('success', 'AI voiceover synthesized cleanly.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Voice generation failed.';
      setError(msg);
      notify('error', msg);
    } finally {
      setLoading(false);
    }
  };

  const loadFromScript = () => {
    if (!draft.script?.fullNarration) {
      notify('info', 'No active script yet. Generate a script first.');
      return;
    }
    setText(draft.script.fullNarration);
    setLanguage(draft.script.language);
    notify('info', 'Loaded active script narration.');
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-white/[0.08] pb-5">
        <h2 className="text-xl font-display font-bold text-white">AI Voice Generator</h2>
        <p className="text-xs text-zinc-400 mt-1">
          Synthesize studio-grade natural WAV narration in English, Hindi, and Marathi powered by Gemini 3.8 TTS.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form
          onSubmit={handleGenerate}
          className="lg:col-span-8 bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="space-y-1.5">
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

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-zinc-300">Voice Persona</label>
              <select
                value={voiceName}
                onChange={(e) => setVoiceName(e.target.value)}
                className="w-full h-10 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-sm text-white focus:outline-none focus:border-[#E11D48]"
              >
                {VOICES.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.id}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-zinc-300">Delivery Style</label>
              <select
                value={stylePrompt}
                onChange={(e) => setStylePrompt(e.target.value)}
                className="w-full h-10 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-sm text-white focus:outline-none focus:border-[#E11D48]"
              >
                {DELIVERY_STYLES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-zinc-300">Narration Script</label>
              <div className="flex items-center gap-3">
                {draft.script && (
                  <button
                    type="button"
                    onClick={loadFromScript}
                    className="text-xs text-rose-400 hover:text-rose-300 whitespace-nowrap"
                  >
                    Import Active Script
                  </button>
                )}
                <span className="text-[11px] font-mono tabular-nums text-zinc-500">
                  {text.length} / 4500 chars
                </span>
              </div>
            </div>
            <textarea
              rows={9}
              maxLength={4500}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Paste or type your English, Hindi (हिन्दी), or Marathi (मराठी) narration text here..."
              className="w-full p-3.5 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-sm text-zinc-100 leading-relaxed placeholder:text-zinc-600 focus:outline-none focus:border-[#E11D48]"
            />
          </div>

          {error && (
            <div className="bg-rose-950/30 border border-rose-500/30 rounded-lg px-4 py-3 text-xs text-rose-300">
              {error}
            </div>
          )}

          <div className="flex items-center justify-between gap-3 pt-1">
            <p className="text-xs text-zinc-500">
              {VOICES.find((v) => v.id === voiceName)?.desc}
            </p>
            <button
              type="submit"
              disabled={loading}
              className="h-10 px-5 inline-flex items-center gap-2 bg-[#E11D48] hover:bg-[#BE123C] disabled:opacity-50 text-white text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mic className="w-4 h-4" />}
              {loading ? 'Synthesizing Audio...' : 'Generate Voiceover'}
            </button>
          </div>
        </form>

        {/* Audio Output Panel */}
        <div className="lg:col-span-4 bg-[#111318] border border-white/[0.08] rounded-xl p-5 flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-sm font-display font-semibold text-white">
              <Volume2 className="w-4 h-4 text-[#E11D48]" />
              Audio Preview & Export
            </div>

            {result ? (
              <div className="space-y-4">
                <audio controls src={result.audioUrl} className="w-full" />
                <div className="divide-y divide-white/[0.06] text-xs">
                  <div className="py-2 flex justify-between">
                    <span className="text-zinc-500">Language</span>
                    <span className="text-zinc-200">{result.language}</span>
                  </div>
                  <div className="py-2 flex justify-between">
                    <span className="text-zinc-500">Voice</span>
                    <span className="text-zinc-200">{result.voiceName}</span>
                  </div>
                  <div className="py-2 flex justify-between">
                    <span className="text-zinc-500">Duration</span>
                    <span className="font-mono tabular-nums text-zinc-200">{result.durationEstimateSec}s</span>
                  </div>
                  <div className="py-2 flex justify-between">
                    <span className="text-zinc-500">Format & Size</span>
                    <span className="font-mono tabular-nums text-zinc-200">
                      WAV · {(result.sizeBytes / 1024).toFixed(0)} KB
                    </span>
                  </div>
                </div>

                <div className="flex flex-col gap-2 pt-2">
                  <a
                    href={`${result.audioUrl}?download=1`}
                    download={`nexora-voice-${result.audioId}.wav`}
                    className="w-full h-9 inline-flex items-center justify-center gap-2 bg-white/[0.08] hover:bg-white/[0.14] text-white text-xs font-medium rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download WAV Audio
                  </a>
                  <button
                    onClick={() => setActiveModule('video')}
                    className="w-full h-9 inline-flex items-center justify-center gap-2 bg-[#E11D48] hover:bg-[#BE123C] text-white text-xs font-medium rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Film className="w-3.5 h-3.5" />
                    Use in AI Video Creator
                  </button>
                </div>
              </div>
            ) : (
              <div className="py-12 text-center space-y-2">
                <p className="text-xs text-zinc-400">
                  Generated WAV narration will appear here for instant audio playback, download, and video timeline syncing.
                </p>
              </div>
            )}
          </div>

          <div className="text-[11px] text-zinc-500 border-t border-white/[0.06] pt-3">
            Supports English, Hindi (Devanagari), and Marathi (Devanagari) with 24kHz uncompressed WAV output.
          </div>
        </div>
      </div>
    </div>
  );
}
