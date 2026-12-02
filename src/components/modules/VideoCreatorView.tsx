import React, { useEffect, useState } from 'react';
import {
  Download,
  Film,
  ImagePlus,
  Loader2,
  Plus,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext';
import { apiRenderVideo } from '../../lib/apiClient';
import { RenderedVideoResult, VideoFormat } from '../../types/studio';
import { renderSceneFrameToDataUrl, SceneFrameSpec } from '../../utils/canvasRender';

interface EditableScene {
  id: string;
  heading: string;
  onScreenText: string;
  subtitle: string;
  visualCue: string;
  durationSec: number;
  imageUrl?: string;
}

const DEFAULT_SCENES: EditableScene[] = [
  {
    id: 'sc_1',
    heading: 'Opening Hook',
    onScreenText: 'The Hidden Shift Changing YouTube Creation',
    subtitle: 'Most creators still spend twelve hours editing a single video manually.',
    visualCue: 'High-contrast dark studio typography opening frame',
    durationSec: 4,
  },
  {
    id: 'sc_2',
    heading: 'Core Insight',
    onScreenText: 'Structured Scripts + Natural Multilingual Narration',
    subtitle: 'Combining focused storytelling with clean visuals keeps viewers watching past minute one.',
    visualCue: 'Editorial timeline graphic with crisp section dividers',
    durationSec: 5,
  },
  {
    id: 'sc_3',
    heading: 'Takeaway',
    onScreenText: 'Publish Consistently With Human Quality Control',
    subtitle: 'Subscribe for more production breakdowns and creator systems.',
    visualCue: 'Clean closing call-to-action frame',
    durationSec: 4,
  },
];

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

export function VideoCreatorView() {
  const { draft, updateDraft, settings, setActiveModule, notify, logActivity, trackUsage } = useStudio();

  const [format, setFormat] = useState<VideoFormat>(draft.format || settings?.defaultFormat || '16:9');
  const [theme, setTheme] = useState<SceneFrameSpec['theme']>('obsidian');
  const [transition, setTransition] = useState<'fade' | 'wipeleft' | 'slideleft' | 'dissolve' | 'none'>('fade');
  const [bgmPreset, setBgmPreset] = useState<'none' | 'ambient_pad' | 'lo_fi_pulse' | 'cinematic_drone'>('ambient_pad');
  const [bgmVolume, setBgmVolume] = useState(0.16);
  const [burnSubtitles, setBurnSubtitles] = useState(true);
  const [useActiveVoice, setUseActiveVoice] = useState(Boolean(draft.voice));
  const [customBgmFile, setCustomBgmFile] = useState<File | null>(null);
  const [scenes, setScenes] = useState<EditableScene[]>(() => {
    if (draft.script?.scenes?.length) {
      return draft.script.scenes.map((s) => ({
        id: `sc_${s.sceneNumber}_${Math.random().toString(36).slice(2, 6)}`,
        heading: s.heading,
        onScreenText: s.onScreenText || s.heading,
        subtitle: s.narration.slice(0, 160),
        visualCue: s.visualCue,
        durationSec: Math.max(3, Math.min(20, s.durationSec || 5)),
      }));
    }
    return DEFAULT_SCENES;
  });

  const [rendering, setRendering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rendered, setRendered] = useState<RenderedVideoResult | null>(draft.video);

  useEffect(() => {
    if (draft.voice) setUseActiveVoice(true);
  }, [draft.voice]);

  const importScriptScenes = () => {
    if (!draft.script?.scenes?.length) {
      notify('info', 'No generated script found. Create one in Script Generator first.');
      return;
    }
    setScenes(
      draft.script.scenes.map((s) => ({
        id: `sc_${s.sceneNumber}_${Date.now()}`,
        heading: s.heading,
        onScreenText: s.onScreenText || s.heading,
        subtitle: s.narration.slice(0, 160),
        visualCue: s.visualCue,
        durationSec: Math.max(3, Math.min(20, s.durationSec || 5)),
      }))
    );
    notify('success', `Loaded ${draft.script.scenes.length} scenes from active script.`);
  };

  const handleSceneImageUpload = (sceneId: string, file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setScenes((prev) =>
          prev.map((s) => (s.id === sceneId ? { ...s, imageUrl: reader.result as string } : s))
        );
      }
    };
    reader.readAsDataURL(file);
  };

  const addScene = () => {
    setScenes((prev) => [
      ...prev,
      {
        id: `sc_${Date.now()}`,
        heading: `Scene ${prev.length + 1}`,
        onScreenText: 'Key Point Headline',
        subtitle: 'Narration caption for this scene.',
        visualCue: 'Original visual cue',
        durationSec: 4,
      },
    ]);
  };

  const removeScene = (id: string) => {
    if (scenes.length <= 1) return;
    setScenes((prev) => prev.filter((s) => s.id !== id));
  };

  const handleRenderMp4 = async () => {
    setRendering(true);
    setError(null);
    try {
      const preparedScenes: { frameBase64: string; durationSec: number; subtitle: string }[] = [];
      for (let i = 0; i < scenes.length; i++) {
        const sc = scenes[i];
        let bgImage: HTMLImageElement | null = null;
        if (sc.imageUrl) {
          bgImage = await loadImageElement(sc.imageUrl).catch(() => null);
        }
        // Bake crisp subtitles directly onto the frame when enabled so English, Hindi, and Marathi scripts render cleanly
        const frameBase64 = renderSceneFrameToDataUrl({
          sceneNumber: i + 1,
          totalScenes: scenes.length,
          heading: sc.heading,
          onScreenText: sc.onScreenText,
          subtitle: sc.subtitle,
          visualCue: sc.visualCue,
          bgImage,
          theme,
          format,
          bakeSubtitleOnFrame: burnSubtitles,
        });
        preparedScenes.push({
          frameBase64,
          durationSec: sc.durationSec,
          subtitle: sc.subtitle,
        });
      }

      const output = await apiRenderVideo({
        scenes: preparedScenes,
        format,
        transition,
        // We already baked multilingual-safe subtitles cleanly on the canvas frames, while still generating downloadable SRT on the server
        burnSubtitles: false,
        audioId: useActiveVoice && draft.voice ? draft.voice.audioId : undefined,
        bgmPreset: customBgmFile ? 'none' : bgmPreset,
        bgmFile: customBgmFile,
        bgmVolume,
      });

      setRendered(output);
      updateDraft({ video: output, format });
      void trackUsage('videosRenderedCount');
      await logActivity(
        'Video Creator',
        `Rendered ${output.format} MP4 via FFmpeg`,
        'success',
        `${output.durationSec}s · ${(output.sizeBytes / (1024 * 1024)).toFixed(2)} MB`
      );
      notify('success', 'MP4 video rendered via FFmpeg and ready for preview.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'FFmpeg rendering failed.';
      setError(msg);
      notify('error', msg);
    } finally {
      setRendering(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/[0.08] pb-5">
        <div>
          <h2 className="text-xl font-display font-bold text-white">AI Video Creator (FFmpeg Engine)</h2>
          <p className="text-xs text-zinc-400 mt-1">
            Compile scripts, original scene visuals, AI narration, copyright-free background audio, subtitles, and transitions into YouTube-ready H.264 MP4 files.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {draft.script && (
            <button
              onClick={importScriptScenes}
              className="px-3 py-2 text-xs font-medium bg-white/[0.06] hover:bg-white/[0.11] text-zinc-200 rounded-lg whitespace-nowrap"
            >
              Load Script Scenes
            </button>
          )}
          <button
            onClick={() => void handleRenderMp4()}
            disabled={rendering}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[#E11D48] hover:bg-[#BE123C] disabled:opacity-50 text-white rounded-lg transition-colors whitespace-nowrap"
          >
            {rendering ? <Loader2 className="w-4 h-4 animate-spin" /> : <Film className="w-4 h-4" />}
            {rendering ? 'Rendering MP4...' : 'Render MP4 Video'}
          </button>
        </div>
      </div>

      {/* Format, Audio, Transitions Settings */}
      <div className="bg-[#111318] border border-white/[0.08] rounded-xl p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-zinc-300">Aspect Format</label>
          <select
            value={format}
            onChange={(e) => setFormat(e.target.value as VideoFormat)}
            className="w-full h-9 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-xs text-white"
          >
            <option value="16:9">16:9 Landscape (1280×720)</option>
            <option value="9:16">9:16 Shorts (720×1280)</option>
          </select>
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-zinc-300">Visual Theme</label>
          <select
            value={theme}
            onChange={(e) => setTheme(e.target.value as SceneFrameSpec['theme'])}
            className="w-full h-9 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-xs text-white"
          >
            <option value="obsidian">Obsidian Studio</option>
            <option value="crimson-editorial">Crimson Editorial</option>
            <option value="cobalt-tech">Cobalt Tech</option>
            <option value="emerald-finance">Emerald Finance</option>
          </select>
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-zinc-300">Scene Transition</label>
          <select
            value={transition}
            onChange={(e) =>
              setTransition(e.target.value as 'fade' | 'wipeleft' | 'slideleft' | 'dissolve' | 'none')
            }
            className="w-full h-9 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-xs text-white"
          >
            <option value="fade">Crossfade</option>
            <option value="dissolve">Dissolve</option>
            <option value="wipeleft">Wipe Left</option>
            <option value="slideleft">Slide Left</option>
            <option value="none">Hard Cut</option>
          </select>
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-zinc-300">Royalty-Free BGM</label>
          <select
            value={bgmPreset}
            onChange={(e) =>
              setBgmPreset(e.target.value as 'none' | 'ambient_pad' | 'lo_fi_pulse' | 'cinematic_drone')
            }
            disabled={Boolean(customBgmFile)}
            className="w-full h-9 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-xs text-white disabled:opacity-50"
          >
            <option value="ambient_pad">Synthesized Ambient Pad</option>
            <option value="lo_fi_pulse">Synthesized Lo-Fi Pulse</option>
            <option value="cinematic_drone">Documentary Drone</option>
            <option value="none">No Background Music</option>
          </select>
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-zinc-300">Licensed Audio Upload</label>
          <input
            type="file"
            accept="audio/mp3,audio/wav,audio/mpeg"
            onChange={(e) => setCustomBgmFile(e.target.files?.[0] || null)}
            className="w-full text-[11px] text-zinc-400 file:mr-2 file:py-1.5 file:px-2.5 file:rounded-md file:border-0 file:text-xs file:bg-white/[0.08] file:text-zinc-200"
          />
        </div>

        <div className="sm:col-span-2 lg:col-span-5 flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-white/[0.06]">
          <div className="flex flex-wrap items-center gap-6">
            <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={burnSubtitles}
                onChange={(e) => setBurnSubtitles(e.target.checked)}
                className="accent-[#E11D48]"
              />
              Automatic On-Screen Subtitles + SRT
            </label>
            <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={useActiveVoice}
                disabled={!draft.voice}
                onChange={(e) => setUseActiveVoice(e.target.checked)}
                className="accent-[#E11D48]"
              />
              {draft.voice
                ? `Sync Active AI Voice (${draft.voice.voiceName} · ${draft.voice.durationEstimateSec}s)`
                : 'No AI Voice generated yet (silent or BGM only)'}
            </label>
          </div>
          <div className="flex items-center gap-2 text-xs text-zinc-400">
            <span>BGM Mix</span>
            <input
              type="range"
              min={0.05}
              max={0.45}
              step={0.02}
              value={bgmVolume}
              onChange={(e) => setBgmVolume(Number(e.target.value))}
              className="w-24 accent-[#E11D48]"
            />
            <span className="font-mono tabular-nums w-9">{Math.round(bgmVolume * 100)}%</span>
          </div>
        </div>
      </div>

      {error && (
        <div className="bg-rose-950/30 border border-rose-500/30 rounded-lg px-4 py-3 text-xs text-rose-300">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Scene Timeline Editor */}
        <div className="lg:col-span-7 bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-display font-semibold text-white">
              Scene Timeline ({scenes.length} scenes)
            </h3>
            <button
              onClick={addScene}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 rounded-lg whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Scene
            </button>
          </div>

          <div className="divide-y divide-white/[0.08]">
            {scenes.map((sc, idx) => (
              <div key={sc.id} className="py-4 first:pt-0 last:pb-0 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-mono text-zinc-400 tabular-nums">
                    Scene {String(idx + 1).padStart(2, '0')}
                  </span>
                  <div className="flex items-center gap-3">
                    <label className="text-[11px] text-zinc-400 flex items-center gap-1.5">
                      Sec:
                      <input
                        type="number"
                        min={2}
                        max={30}
                        value={sc.durationSec}
                        onChange={(e) =>
                          setScenes((prev) =>
                            prev.map((item) =>
                              item.id === sc.id
                                ? { ...item, durationSec: Math.max(2, Number(e.target.value) || 4) }
                                : item
                            )
                          )
                        }
                        className="w-14 h-7 px-2 rounded bg-[#0A0B0E] border border-white/[0.1] font-mono tabular-nums text-xs text-white"
                      />
                    </label>
                    <label className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-white cursor-pointer">
                      <ImagePlus className="w-3.5 h-3.5" />
                      <span>{sc.imageUrl ? 'Replace Visual' : 'Add Visual'}</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        onChange={(e) => handleSceneImageUpload(sc.id, e.target.files?.[0])}
                      />
                    </label>
                    {scenes.length > 1 && (
                      <button
                        onClick={() => removeScene(sc.id)}
                        className="p-1 text-zinc-500 hover:text-rose-400"
                        aria-label="Remove scene"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    value={sc.onScreenText}
                    onChange={(e) =>
                      setScenes((prev) =>
                        prev.map((item) => (item.id === sc.id ? { ...item, onScreenText: e.target.value } : item))
                      )
                    }
                    placeholder="On-screen kinetic headline"
                    className="h-9 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.08] text-xs text-white"
                  />
                  <input
                    type="text"
                    value={sc.heading}
                    onChange={(e) =>
                      setScenes((prev) =>
                        prev.map((item) => (item.id === sc.id ? { ...item, heading: e.target.value } : item))
                      )
                    }
                    placeholder="Section label"
                    className="h-9 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.08] text-xs text-zinc-300"
                  />
                </div>

                <textarea
                  rows={2}
                  value={sc.subtitle}
                  onChange={(e) =>
                    setScenes((prev) =>
                      prev.map((item) => (item.id === sc.id ? { ...item, subtitle: e.target.value } : item))
                    )
                  }
                  placeholder="Subtitle line for this scene"
                  className="w-full p-2.5 rounded-lg bg-[#0A0B0E] border border-white/[0.08] text-xs text-zinc-300"
                />
              </div>
            ))}
          </div>
        </div>

        {/* MP4 Video Preview & Export */}
        <div className="lg:col-span-5 bg-[#111318] border border-white/[0.08] rounded-xl p-5 flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            <h3 className="text-sm font-display font-semibold text-white">Video Preview & MP4 Export</h3>

            {rendered ? (
              <div className="space-y-4">
                <div className="rounded-lg overflow-hidden bg-black border border-white/[0.08] flex justify-center">
                  <video
                    key={rendered.videoUrl}
                    controls
                    src={rendered.videoUrl}
                    className={rendered.format === '9:16' ? 'max-h-[420px]' : 'w-full aspect-video'}
                  />
                </div>

                <div className="divide-y divide-white/[0.06] text-xs">
                  <div className="py-2 flex justify-between">
                    <span className="text-zinc-500">Resolution</span>
                    <span className="font-mono tabular-nums text-zinc-200">
                      {rendered.width}×{rendered.height} ({rendered.format})
                    </span>
                  </div>
                  <div className="py-2 flex justify-between">
                    <span className="text-zinc-500">Duration</span>
                    <span className="font-mono tabular-nums text-zinc-200">{rendered.durationSec}s</span>
                  </div>
                  <div className="py-2 flex justify-between">
                    <span className="text-zinc-500">MP4 File Size</span>
                    <span className="font-mono tabular-nums text-zinc-200">
                      {(rendered.sizeBytes / (1024 * 1024)).toFixed(2)} MB
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <a
                    href={`${rendered.videoUrl}?download=1`}
                    download={`nexora-${rendered.videoId}.mp4`}
                    className="h-9 inline-flex items-center justify-center gap-1.5 bg-white/[0.08] hover:bg-white/[0.14] text-white text-xs font-medium rounded-lg whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export MP4
                  </a>
                  <a
                    href={`${rendered.srtUrl}?download=1`}
                    download={`nexora-${rendered.videoId}.srt`}
                    className="h-9 inline-flex items-center justify-center gap-1.5 bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 text-xs font-medium rounded-lg whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export SRT
                  </a>
                </div>

                <button
                  onClick={() => setActiveModule('publishing')}
                  className="w-full h-10 inline-flex items-center justify-center gap-2 bg-[#E11D48] hover:bg-[#BE123C] text-white text-xs font-medium rounded-lg transition-colors whitespace-nowrap"
                >
                  <UploadCloud className="w-4 h-4" />
                  Send MP4 to Video Publishing
                </button>
              </div>
            ) : (
              <div className="aspect-video rounded-lg bg-[#0A0B0E] border border-white/[0.08] flex flex-col items-center justify-center p-6 text-center space-y-2">
                <Film className="w-6 h-6 text-zinc-600" />
                <p className="text-xs text-zinc-400">
                  Click &ldquo;Render MP4 Video&rdquo; to encode your scenes, transitions, voiceover, and royalty-free background music using FFmpeg.
                </p>
              </div>
            )}
          </div>

          <p className="text-[11px] text-zinc-500 border-t border-white/[0.06] pt-3">
            Copyright policy: Only original generated visuals, user-uploaded assets, and copyright-free synthesized or user-licensed audio tracks are rendered.
          </p>
        </div>
      </div>
    </div>
  );
}
