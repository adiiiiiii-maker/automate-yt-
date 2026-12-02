import React, { useEffect, useRef, useState } from 'react';
import { Download, Image as ImageIcon, Loader2, Sparkles, Upload, UploadCloud } from 'lucide-react';
import { useStudio } from '../../context/StudioContext';
import { apiGenerateThumbnailConcepts } from '../../lib/apiClient';
import { ThumbnailConcept } from '../../types/studio';
import { drawThumbnailToCanvas, ThumbnailCanvasState } from '../../utils/canvasRender';

const TEMPLATES: {
  id: string;
  label: string;
  preset: Partial<ThumbnailCanvasState>;
}[] = [
  {
    id: 'crimson-split',
    label: 'Crimson Breakdown',
    preset: {
      bgStart: '#0A0B0E',
      bgEnd: '#230A13',
      accentColor: '#E11D48',
      textColor: '#FFFFFF',
      layout: 'split-bold',
    },
  },
  {
    id: 'cobalt-tech',
    label: 'Tech Documentary',
    preset: {
      bgStart: '#070D19',
      bgEnd: '#102347',
      accentColor: '#3B82F6',
      textColor: '#F8FAFC',
      layout: 'editorial-bar',
    },
  },
  {
    id: 'amber-alert',
    label: 'High-Contrast Analysis',
    preset: {
      bgStart: '#120E08',
      bgEnd: '#261D0D',
      accentColor: '#F59E0B',
      textColor: '#FFFFFF',
      layout: 'comparison-frame',
    },
  },
  {
    id: 'cinematic-slate',
    label: 'Cinematic Center',
    preset: {
      bgStart: '#0D0F14',
      bgEnd: '#1F2430',
      accentColor: '#10B981',
      textColor: '#FFFFFF',
      layout: 'cinematic-center',
    },
  },
];

export function ThumbnailStudioView() {
  const { draft, updateDraft, settings, setActiveModule, notify, logActivity, trackUsage } = useStudio();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [topic, setTopic] = useState(draft.topic || draft.script?.title || '');
  const [concepts, setConcepts] = useState<ThumbnailConcept[]>([]);
  const [loadingConcepts, setLoadingConcepts] = useState(false);
  const [uploadedImg, setUploadedImg] = useState<HTMLImageElement | null>(null);

  const [canvasState, setCanvasState] = useState<ThumbnailCanvasState>({
    headline: draft.topic ? draft.topic.slice(0, 38) : 'THE REAL SHIFT IN 2026',
    subheadline: 'Data-backed creator breakdown',
    kicker: 'DEEP DIVE',
    bgStart: '#0A0B0E',
    bgEnd: '#230A13',
    accentColor: '#E11D48',
    textColor: '#FFFFFF',
    layout: 'split-bold',
    fontSize: 96,
    imageOpacity: 0.72,
    uploadedImage: null,
  });

  useEffect(() => {
    if (!canvasRef.current) return;
    drawThumbnailToCanvas(canvasRef.current, { ...canvasState, uploadedImage: uploadedImg });
  }, [canvasState, uploadedImg]);

  const handleGenerateConcepts = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetTopic = topic.trim() || canvasState.headline;
    if (!targetTopic) {
      notify('error', 'Enter a video topic to generate AI thumbnail concepts.');
      return;
    }
    setLoadingConcepts(true);
    try {
      const list = await apiGenerateThumbnailConcepts({
        topic: targetTopic,
        niche: draft.niche,
        language: draft.language || settings?.defaultLanguage || 'English',
      });
      setConcepts(list);
      if (list[0]) {
        applyConcept(list[0]);
      }
      void trackUsage('geminiCallsCount');
      await logActivity('Thumbnail Studio', 'Generated AI thumbnail concepts', 'success', targetTopic);
      notify('success', `Generated ${list.length} high-CTR thumbnail concepts.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Concept generation failed.');
    } finally {
      setLoadingConcepts(false);
    }
  };

  const applyConcept = (c: ThumbnailConcept) => {
    const validLayouts = new Set(['split-bold', 'cinematic-center', 'editorial-bar', 'comparison-frame']);
    setCanvasState((prev) => ({
      ...prev,
      headline: c.headline || prev.headline,
      subheadline: c.subheadline || '',
      kicker: c.kicker || '',
      bgStart: c.bgStart || prev.bgStart,
      bgEnd: c.bgEnd || prev.bgEnd,
      accentColor: c.accentColor || prev.accentColor,
      textColor: c.textColor || '#FFFFFF',
      layout: validLayouts.has(c.layout) ? c.layout : 'split-bold',
    }));
  };

  const handleImageUpload = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') return;
      const img = new Image();
      img.onload = () => setUploadedImg(img);
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  };

  const exportPng = () => {
    if (!canvasRef.current) return;
    const dataUrl = canvasRef.current.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `nexora-thumbnail-1280x720.png`;
    a.click();
    notify('success', 'Exported 1280×720 (16:9) PNG thumbnail.');
  };

  const attachToPublishing = () => {
    if (!canvasRef.current) return;
    const dataUrl = canvasRef.current.toDataURL('image/png');
    updateDraft({ thumbnailDataUrl: dataUrl });
    setActiveModule('publishing');
    notify('success', '16:9 thumbnail attached to Video Publishing.');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/[0.08] pb-5">
        <div>
          <h2 className="text-xl font-display font-bold text-white">Thumbnail Studio</h2>
          <p className="text-xs text-zinc-400 mt-1">
            AI-directed CTR thumbnail concepts, studio templates, custom typography, image compositing, and exact 1280×720 (16:9) export.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={exportPng}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-white/[0.08] hover:bg-white/[0.14] text-white rounded-lg whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export 16:9 PNG
          </button>
          <button
            onClick={attachToPublishing}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#E11D48] hover:bg-[#BE123C] text-white rounded-lg whitespace-nowrap"
          >
            <UploadCloud className="w-3.5 h-3.5" />
            Attach to Publish
          </button>
        </div>
      </div>

      {/* AI Concept Generator */}
      <form
        onSubmit={handleGenerateConcepts}
        className="bg-[#111318] border border-white/[0.08] rounded-xl p-4 flex flex-col sm:flex-row gap-3"
      >
        <input
          type="text"
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          placeholder="Enter video topic or title for AI thumbnail direction..."
          className="flex-1 h-10 px-3.5 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-[#E11D48]"
        />
        <button
          type="submit"
          disabled={loadingConcepts}
          className="h-10 px-5 inline-flex items-center justify-center gap-2 bg-[#E11D48] hover:bg-[#BE123C] disabled:opacity-50 text-white text-xs font-medium rounded-lg whitespace-nowrap shrink-0"
        >
          {loadingConcepts ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
          {loadingConcepts ? 'Generating Concepts...' : 'Generate AI Concepts'}
        </button>
      </form>

      {concepts.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {concepts.map((c, idx) => (
            <button
              key={idx}
              onClick={() => applyConcept(c)}
              className="text-left bg-[#111318] hover:bg-[#161922] border border-white/[0.08] hover:border-white/[0.2] rounded-xl p-4 space-y-1.5 transition-colors"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white">{c.name}</span>
                <span className="w-3 h-3 rounded-sm shrink-0" style={{ backgroundColor: c.accentColor }} />
              </div>
              <div className="text-sm font-display font-bold text-zinc-100">{c.headline}</div>
              <p className="text-[11px] text-zinc-400 line-clamp-2">{c.ctrRationale}</p>
            </button>
          ))}
        </div>
      )}

      {/* Main 16:9 Canvas + Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span className="inline-flex items-center gap-1.5 font-medium text-white">
              <ImageIcon className="w-4 h-4 text-[#E11D48]" />
              Live 16:9 Canvas Preview
            </span>
            <span className="font-mono tabular-nums">1280 × 720 px</span>
          </div>
          <div className="rounded-lg overflow-hidden border border-white/[0.1] bg-black">
            <canvas ref={canvasRef} className="w-full h-auto block aspect-video" />
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="text-xs text-zinc-500 mr-1">Templates:</span>
            {TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                onClick={() => setCanvasState((prev) => ({ ...prev, ...tpl.preset }))}
                className="px-3 py-1.5 text-xs bg-white/[0.05] hover:bg-white/[0.11] text-zinc-200 rounded-md transition-colors whitespace-nowrap"
              >
                {tpl.label}
              </button>
            ))}
          </div>
        </div>

        {/* Inspector Controls */}
        <div className="lg:col-span-4 bg-[#111318] border border-white/[0.08] rounded-xl p-5 space-y-4">
          <h3 className="text-sm font-display font-semibold text-white">Composition Controls</h3>

          <div className="space-y-1.5">
            <label className="block text-xs text-zinc-400">Headline Text</label>
            <input
              type="text"
              value={canvasState.headline}
              onChange={(e) => setCanvasState((p) => ({ ...p, headline: e.target.value }))}
              className="w-full h-9 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-xs text-white"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs text-zinc-400">Subheadline</label>
            <input
              type="text"
              value={canvasState.subheadline}
              onChange={(e) => setCanvasState((p) => ({ ...p, subheadline: e.target.value }))}
              className="w-full h-9 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-xs text-white"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="block text-xs text-zinc-400">Kicker Label</label>
              <input
                type="text"
                value={canvasState.kicker}
                onChange={(e) => setCanvasState((p) => ({ ...p, kicker: e.target.value }))}
                className="w-full h-9 px-3 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-xs text-white"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs text-zinc-400">Layout</label>
              <select
                value={canvasState.layout}
                onChange={(e) =>
                  setCanvasState((p) => ({
                    ...p,
                    layout: e.target.value as ThumbnailCanvasState['layout'],
                  }))
                }
                className="w-full h-9 px-2.5 rounded-lg bg-[#0A0B0E] border border-white/[0.1] text-xs text-white"
              >
                <option value="split-bold">Split Bold</option>
                <option value="cinematic-center">Cinematic Center</option>
                <option value="editorial-bar">Editorial Bar</option>
                <option value="comparison-frame">Framed Focus</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <label className="space-y-1 text-[11px] text-zinc-400">
              <span>BG Start</span>
              <input
                type="color"
                value={canvasState.bgStart}
                onChange={(e) => setCanvasState((p) => ({ ...p, bgStart: e.target.value }))}
                className="w-full h-8 rounded bg-transparent cursor-pointer"
              />
            </label>
            <label className="space-y-1 text-[11px] text-zinc-400">
              <span>BG End</span>
              <input
                type="color"
                value={canvasState.bgEnd}
                onChange={(e) => setCanvasState((p) => ({ ...p, bgEnd: e.target.value }))}
                className="w-full h-8 rounded bg-transparent cursor-pointer"
              />
            </label>
            <label className="space-y-1 text-[11px] text-zinc-400">
              <span>Accent</span>
              <input
                type="color"
                value={canvasState.accentColor}
                onChange={(e) => setCanvasState((p) => ({ ...p, accentColor: e.target.value }))}
                className="w-full h-8 rounded bg-transparent cursor-pointer"
              />
            </label>
          </div>

          <div className="space-y-1.5">
            <div className="flex justify-between text-xs text-zinc-400">
              <span>Headline Size</span>
              <span className="font-mono tabular-nums">{canvasState.fontSize}px</span>
            </div>
            <input
              type="range"
              min={56}
              max={124}
              value={canvasState.fontSize}
              onChange={(e) => setCanvasState((p) => ({ ...p, fontSize: Number(e.target.value) }))}
              className="w-full accent-[#E11D48]"
            />
          </div>

          <div className="pt-2 border-t border-white/[0.06] space-y-2.5">
            <label className="w-full h-9 inline-flex items-center justify-center gap-2 bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 text-xs font-medium rounded-lg cursor-pointer transition-colors">
              <Upload className="w-3.5 h-3.5" />
              {uploadedImg ? 'Replace Background Image' : 'Upload Background Image'}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => handleImageUpload(e.target.files?.[0])}
              />
            </label>

            {uploadedImg && (
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs text-zinc-400">
                  <span>Photo Blend</span>
                  <button
                    onClick={() => setUploadedImg(null)}
                    className="text-rose-400 hover:text-rose-300"
                  >
                    Remove Image
                  </button>
                </div>
                <input
                  type="range"
                  min={0.2}
                  max={1}
                  step={0.05}
                  value={canvasState.imageOpacity}
                  onChange={(e) => setCanvasState((p) => ({ ...p, imageOpacity: Number(e.target.value) }))}
                  className="w-full accent-[#E11D48]"
                />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
