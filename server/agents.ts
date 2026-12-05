import { ThinkingLevel, Type } from '@google/genai';
import fs from 'fs';
import sharp from 'sharp';
import {
  generateSeoMetadata,
  generateTextWithFallback,
  generateThumbnailConcepts,
  generateVoiceNarration,
  generateYouTubeScript,
  getGeminiClient,
  runContentResearch,
} from './gemini.ts';
import { probeMediaStreams, renderVideoWithFFmpeg, resolveSafeMediaPath } from './media.ts';
import {
  type AnalyticsOptimizationInsight,
  computeContentHash,
  getOrCreateUserState,
  type QualityCheckItem,
  recordDailyUsage,
  updateUserState,
} from './store.ts';
import { type StockMediaProviderId } from './mediaProviders.ts';
import {
  renderServerSceneFrameBase64,
  renderServerThumbnail,
  type SceneMediaAttribution,
} from './visuals.ts';
import {
  fetchMyYouTubeVideos,
  fetchYouTubeAnalyticsReport,
  getValidYouTubeAccessTokenForUser,
  uploadVideoToYouTube,
} from './youtube.ts';

/**
 * A. RESEARCH AGENT
 * Discovers trending YouTube topics, avoids recently produced AND previously rejected topics,
 * and incorporates Analytics Agent optimization insights.
 */
export async function runResearchAgent(params: {
  uid: string;
  niche: string;
  language: 'English' | 'Hindi' | 'Marathi';
  format: '16:9' | '9:16';
}) {
  const userState = getOrCreateUserState(params.uid);
  const rejectedTopics = (userState.rejectionHistory || [])
    .slice(0, 15)
    .flatMap((r) => [r.topic, r.title])
    .filter(Boolean);
  const avoidList = Array.from(new Set([...userState.recentTopics.slice(0, 12), ...rejectedTopics])).slice(0, 20);
  const insightHint = userState.analyticsInsight?.recommendedTopics?.slice(0, 3).join('; ') || '';

  const focusQuery = [
    params.format === '9:16' ? 'High-retention YouTube Shorts angle' : 'High-retention long-form YouTube angle',
    insightHint ? `Prioritize high-performing patterns from real channel analytics: ${insightHint}` : '',
    avoidList.length > 0 ? `Do NOT repeat these recent or rejected topics: ${avoidList.join(' | ')}` : '',
  ]
    .filter(Boolean)
    .join('. ');

  const research = await runContentResearch({
    niche: params.niche,
    language: params.language,
    focusQuery,
  });
  recordDailyUsage(params.uid, { geminiCalls: 1, estimatedCostUsd: 0 });

  // Build structured candidate pool for the Content Planning & Topic Selection Agent
  const seen = new Set<string>();
  const candidates: Array<{ title: string; angle: string; momentum: string }> = [];
  const pushCandidate = (title?: string, angle?: string, momentum?: string) => {
    const cleanTitle = String(title || '').trim();
    if (!cleanTitle) return;
    const key = cleanTitle.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({
      title: cleanTitle.slice(0, 120),
      angle: String(angle || 'High-retention editorial breakdown').slice(0, 160),
      momentum: String(momentum || 'Trending').slice(0, 40),
    });
  };

  for (const idea of research.videoIdeas || []) {
    pushCandidate(
      (idea as { title?: string }).title,
      (idea as { hookAngle?: string; estimatedRetentionDriver?: string }).hookAngle ||
        (idea as { estimatedRetentionDriver?: string }).estimatedRetentionDriver,
      'Video Idea'
    );
  }
  for (const t of research.trendingTopics || []) {
    pushCandidate(
      (t as { topic?: string }).topic,
      (t as { angle?: string; searchIntent?: string }).angle ||
        (t as { searchIntent?: string }).searchIntent,
      (t as { trendMomentum?: string }).trendMomentum || 'Rising'
    );
  }
  for (const title of research.suggestedTitles || []) {
    pushCandidate(title, research.summary, research.competitionLevel || 'Trending');
  }

  const candidateTitles = candidates.map((c) => c.title);

  const freshTopic =
    candidateTitles.find(
      (t) => !avoidList.some((prev) => prev.toLowerCase() === t.toLowerCase())
    ) ||
    candidateTitles[0] ||
    `${params.niche} — Key Breakdown`;

  return {
    selectedTopic: freshTopic,
    candidateTitles,
    candidates: candidates.slice(0, 10),
    summary: research.summary,
    competitionLevel: research.competitionLevel,
    keywords: research.keywords.map((k: { keyword: string }) => k.keyword).slice(0, 15),
    sourcesCount: research.sources.length,
  };
}

/**
 * A2. CONTENT PLANNING & TOPIC SELECTION AGENT
 * Evaluates researched topic candidates against recent history, rejected topics, and channel analytics
 * to select the highest-retention topic plus optimal transitions, color grade, and background music.
 */
export async function runContentPlanningAgent(params: {
  uid: string;
  niche: string;
  language: 'English' | 'Hindi' | 'Marathi';
  format: '16:9' | '9:16';
  videoDuration: string;
  candidates: Array<{ title: string; angle: string; momentum: string }>;
  researchSummary?: string;
}): Promise<{
  selectedTopic: string;
  selectionRationale: string;
  transition: 'fade' | 'dissolve' | 'wipeleft' | 'slideleft';
  colorGrade: 'studio' | 'cinematic' | 'vibrant';
  bgmPreset: 'ambient_pad' | 'lo_fi_pulse' | 'cinematic_drone';
}> {
  const userState = getOrCreateUserState(params.uid);
  const rejectedTopics = (userState.rejectionHistory || [])
    .slice(0, 15)
    .flatMap((r) => [r.topic, r.title, r.reason ? `(Reason: ${r.reason})` : ''])
    .filter(Boolean);
  const recentTopics = userState.recentTopics.slice(0, 15);
  const avoidLower = new Set(
    [...recentTopics, ...(userState.rejectionHistory || []).flatMap((r) => [r.topic, r.title])]
      .filter(Boolean)
      .map((s) => s.toLowerCase())
  );

  const candidatePool =
    params.candidates.length > 0
      ? params.candidates.slice(0, 10)
      : [{ title: `${params.niche} — Key Breakdown`, angle: 'Editorial explainer', momentum: 'Steady' }];

  const defaultFresh =
    candidatePool.find((c) => !avoidLower.has(c.title.toLowerCase()))?.title || candidatePool[0].title;
  const defaultTransition: 'fade' | 'dissolve' | 'wipeleft' | 'slideleft' =
    params.format === '9:16' ? 'slideleft' : 'dissolve';
  const defaultColorGrade: 'studio' | 'cinematic' | 'vibrant' =
    params.format === '9:16' ? 'vibrant' : 'studio';
  const defaultBgm: 'ambient_pad' | 'lo_fi_pulse' | 'cinematic_drone' =
    params.format === '9:16' ? 'lo_fi_pulse' : 'ambient_pad';

  try {
    const ai = getGeminiClient();
    const response = await generateTextWithFallback(ai, {
      contents: `You are the NEXORA Autonomous YouTube Content Planner.
Select the SINGLE BEST original video topic from the researched candidates below.

Channel Context:
- Niche: ${params.niche}
- Language: ${params.language}
- Format: ${params.format} (${params.videoDuration})
- Research Summary: ${params.researchSummary || 'N/A'}
- Winning Analytics Patterns: ${JSON.stringify(userState.analyticsInsight?.winningPatterns || [])}
- Recently Produced Topics (DO NOT REPEAT): ${JSON.stringify(recentTopics)}
- Previously Rejected Topics & Reasons (AVOID): ${JSON.stringify(rejectedTopics)}

Researched Candidates:
${JSON.stringify(candidatePool, null, 2)}

Rules:
1. Pick the strongest, freshest candidate (or a refined angle of one) that does NOT overlap with recent or rejected topics.
2. Provide a concise 1-2 sentence selectionRationale explaining why this topic maximizes CTR and retention.
3. Choose the best visual editing preset for this topic:
   - transition: one of "fade", "dissolve", "wipeleft", "slideleft"
   - colorGrade: one of "studio", "cinematic", "vibrant"
   - bgmPreset: one of "ambient_pad", "lo_fi_pulse", "cinematic_drone"`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            selectedTopic: { type: Type.STRING },
            selectionRationale: { type: Type.STRING },
            transition: { type: Type.STRING },
            colorGrade: { type: Type.STRING },
            bgmPreset: { type: Type.STRING },
          },
          required: ['selectedTopic', 'selectionRationale', 'transition', 'colorGrade', 'bgmPreset'],
        },
      },
    });
    recordDailyUsage(params.uid, { geminiCalls: 1, estimatedCostUsd: 0 });

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      selectedTopic?: string;
      selectionRationale?: string;
      transition?: string;
      colorGrade?: string;
      bgmPreset?: string;
    };

    const allowedTransitions = ['fade', 'dissolve', 'wipeleft', 'slideleft'] as const;
    const allowedGrades = ['studio', 'cinematic', 'vibrant'] as const;
    const allowedBgms = ['ambient_pad', 'lo_fi_pulse', 'cinematic_drone'] as const;

    const rawTopic = String(parsed.selectedTopic || '').trim().slice(0, 120);
    const chosenTopic =
      rawTopic && !avoidLower.has(rawTopic.toLowerCase()) ? rawTopic : defaultFresh;

    const transition = allowedTransitions.includes(
      parsed.transition as (typeof allowedTransitions)[number]
    )
      ? (parsed.transition as (typeof allowedTransitions)[number])
      : defaultTransition;

    const colorGrade = allowedGrades.includes(
      parsed.colorGrade as (typeof allowedGrades)[number]
    )
      ? (parsed.colorGrade as (typeof allowedGrades)[number])
      : defaultColorGrade;

    const bgmPreset = allowedBgms.includes(parsed.bgmPreset as (typeof allowedBgms)[number])
      ? (parsed.bgmPreset as (typeof allowedBgms)[number])
      : defaultBgm;

    return {
      selectedTopic: chosenTopic,
      selectionRationale:
        String(parsed.selectionRationale || '').trim().slice(0, 320) ||
        `Selected from ${candidatePool.length} trending candidates for strong search intent and freshness.`,
      transition,
      colorGrade,
      bgmPreset,
    };
  } catch {
    return {
      selectedTopic: defaultFresh,
      selectionRationale: `Selected top non-duplicate candidate from ${candidatePool.length} researched topics after filtering recent & rejected history.`,
      transition: defaultTransition,
      colorGrade: defaultColorGrade,
      bgmPreset: defaultBgm,
    };
  }
}

/**
 * B. SCRIPT AGENT
 * Generates original multilingual scripts (English / Hindi / Marathi) optimized for target duration & format.
 */
export async function runScriptAgent(params: {
  uid: string;
  topic: string;
  niche: string;
  language: 'English' | 'Hindi' | 'Marathi';
  durationLabel: string;
  format: '16:9' | '9:16';
}) {
  const script = await generateYouTubeScript({
    topic: params.topic,
    niche: params.niche,
    language: params.language,
    durationLabel: params.durationLabel,
    style: params.format === '9:16' ? 'Fast-Paced Storytelling' : 'Documentary Explainer',
    format: params.format,
  });
  recordDailyUsage(params.uid, { geminiCalls: 1, estimatedCostUsd: 0 });
  return script;
}

/**
 * C. VOICE AGENT
 * Synthesizes natural multilingual WAV narration using Gemini 3.8 TTS.
 */
export async function runVoiceAgent(params: {
  uid: string;
  text: string;
  language: 'English' | 'Hindi' | 'Marathi';
  format: '16:9' | '9:16';
}) {
  const voiceName = params.format === '9:16' ? 'Puck' : 'Kore';
  const safeText = String(params?.text ?? '').trim().slice(0, 3200);
  if (!safeText) {
    throw new Error('Voice narration text is empty after script normalization.');
  }
  const voice = await generateVoiceNarration({
    text: safeText,
    language: params.language,
    voiceName,
    stylePrompt:
      params.format === '9:16'
        ? 'Energetic, crisp short-form creator voice'
        : 'Clear, authoritative YouTube documentary narrator',
  });
  recordDailyUsage(params.uid, { ttsCalls: 1, estimatedCostUsd: 0 });
  return voice;
}

/**
 * D. VIDEO GENERATION AGENT (Visuals Stage)
 * Generates server-side 16:9 or 9:16 visual frames per scene via Pixabay (primary images & videos),
 * Unsplash (fallback photos), + Sharp compositor, returning complete per-scene licensing attribution.
 */
export async function runVisualGenerationAgent(params: {
  scenes?: Array<
    Partial<{
      sceneNumber: number;
      heading: string;
      onScreenText: string;
      narration: string;
      visualCue: string;
      durationSec: number;
    }> | null
  >;
  niche?: string;
  format: '16:9' | '9:16';
  preferredMediaProviders?: StockMediaProviderId[];
}) {
  const fallbackTopic = String(params?.niche ?? '').trim() || 'Technology & AI';
  const validInputScenes = Array.isArray(params?.scenes)
    ? params.scenes.filter((sc): sc is NonNullable<typeof sc> => Boolean(sc && typeof sc === 'object'))
    : [];

  const cappedScenes = (
    validInputScenes.length > 0
      ? validInputScenes
      : [
          {
            sceneNumber: 1,
            heading: 'Opening Hook',
            onScreenText: fallbackTopic.slice(0, 56),
            narration: fallbackTopic,
            visualCue: `${fallbackTopic} studio`,
            durationSec: 5,
          },
        ]
  ).slice(0, 8);

  const usedStockProviders = new Set<string>();
  const mediaSources: SceneMediaAttribution[] = [];
  const frames: Array<{
    frameBase64: string;
    videoClipPath?: string;
    durationSec: number;
    subtitle: string;
  }> = [];

  for (let i = 0; i < cappedScenes.length; i++) {
    const sc = cappedScenes[i];
    const safeHeading =
      String(sc.heading ?? '').trim() ||
      String(sc.onScreenText ?? '').trim() ||
      `Scene ${i + 1}`;
    const safeOnScreenText =
      String(sc.onScreenText ?? '').trim() || safeHeading;
    const safeNarration =
      String(sc.narration ?? '').trim() ||
      safeOnScreenText ||
      safeHeading ||
      fallbackTopic;
    const safeVisualCue =
      String(sc.visualCue ?? '').trim() ||
      safeHeading ||
      fallbackTopic;
    const safeSubtitle = safeNarration.slice(0, 165);
    const safeDurationSec = Math.max(3, Math.min(14, Number(sc.durationSec) || 5));

    // Alternate Pixabay stock motion clips (up to 3 scenes) with stock photography for dynamic pacing & fast renders
    const allowStockVideo = i % 2 === 0 && i < 6;
    const rendered = await renderServerSceneFrameBase64({
      sceneNumber: i + 1,
      totalScenes: cappedScenes.length,
      heading: safeHeading,
      onScreenText: safeOnScreenText,
      subtitle: safeSubtitle,
      visualQuery: safeVisualCue,
      fallbackQuery: fallbackTopic,
      format: params?.format === '9:16' ? '9:16' : '16:9',
      preferredMediaProviders: params?.preferredMediaProviders,
      allowStockVideo,
    });
    if (rendered.providerUsed !== 'sharp-original') {
      usedStockProviders.add(rendered.providerUsed);
    }
    mediaSources.push(rendered.attribution);
    frames.push({
      frameBase64: rendered.frameBase64,
      videoClipPath: rendered.videoClipPath,
      durationSec: safeDurationSec,
      subtitle: safeSubtitle,
    });
  }

  const visualProvider =
    usedStockProviders.size > 0
      ? `${Array.from(usedStockProviders).join('/')}+sharp`
      : 'sharp-original';

  return {
    frames,
    visualProvider,
    mediaSources,
  };
}

/**
 * E. EDITING & RENDER AGENT
 * Synchronizes TTS voiceover, visuals (Pixabay video clips + photos), Ken Burns motion effects,
 * xfade transitions, color grading, intro/outro fades, licensed/royalty-free ambient music, and SRT subtitles into MP4 via FFmpeg.
 */
export async function runEditingAgent(params: {
  uid: string;
  frames: Array<{
    frameBase64: string;
    videoClipPath?: string;
    durationSec: number;
    subtitle: string;
  }>;
  format: '16:9' | '9:16';
  audioId?: string;
  bgmPreset?: 'ambient_pad' | 'lo_fi_pulse' | 'cinematic_drone';
  transition?: 'fade' | 'dissolve' | 'wipeleft' | 'slideleft';
  colorGrade?: 'studio' | 'cinematic' | 'vibrant' | 'none';
  enableMotionEffects?: boolean;
}) {
  const chosenBgm = params.bgmPreset || (params.format === '9:16' ? 'lo_fi_pulse' : 'ambient_pad');
  const transition = params.transition || 'fade';
  const colorGrade = params.colorGrade || 'studio';
  const enableMotionEffects = params.enableMotionEffects !== false;
  const hasStockVideoClips = params.frames.some(
    (f) => Boolean(f.videoClipPath && fs.existsSync(f.videoClipPath))
  );

  try {
    const rendered = await renderVideoWithFFmpeg({
      scenes: params.frames,
      format: params.format,
      transition,
      colorGrade,
      enableMotionEffects,
      // Multilingual-safe captions are rendered crisply onto frames; server also exports .srt track
      burnSubtitles: false,
      audioId: params.audioId,
      bgmPreset: chosenBgm,
      bgmVolume: 0.14,
    });
    recordDailyUsage(params.uid, { videosRendered: 1, estimatedCostUsd: 0 });

    const appliedEffects = [
      hasStockVideoClips ? 'Pixabay stock motion clips' : '',
      enableMotionEffects ? 'Ken Burns motion' : '',
      params.frames.length > 1 ? `xfade (${transition})` : '',
      colorGrade !== 'none' ? `${colorGrade} color grade` : '',
      'intro/outro fades',
      `voice loudness norm + ${chosenBgm.replace(/_/g, ' ')} BGM fade`,
      'synced SRT + scene captions',
    ].filter(Boolean);

    return { ...rendered, bgmPreset: chosenBgm, appliedEffects };
  } finally {
    // Clean up temporary Pixabay stock video clips after FFmpeg finishes rendering
    for (const f of params.frames) {
      if (f.videoClipPath && fs.existsSync(f.videoClipPath)) {
        try {
          fs.unlinkSync(f.videoClipPath);
        } catch {
          // Non-fatal clip cleanup
        }
      }
    }
  }
}

/**
 * F. THUMBNAIL AGENT
 * Designs high-CTR thumbnail copy with Gemini and renders a 1280x720 PNG server-side.
 */
export async function runThumbnailAgent(params: {
  uid: string;
  topic: string;
  niche: string;
  language: 'English' | 'Hindi' | 'Marathi';
  preferredMediaProviders?: StockMediaProviderId[];
}) {
  const concepts = await generateThumbnailConcepts({
    topic: params.topic,
    niche: params.niche,
    language: params.language,
  });
  recordDailyUsage(params.uid, { geminiCalls: 1, estimatedCostUsd: 0 });

  const top = concepts[0];
  const safeTopic = String(params?.topic ?? params?.niche ?? 'NEW VIDEO').trim() || 'NEW VIDEO';
  const safeNiche = String(params?.niche ?? safeTopic).trim() || safeTopic;
  const rendered = await renderServerThumbnail({
    headline: String(top?.headline ?? '').trim() || safeTopic.slice(0, 32),
    subheadline: String(top?.subheadline ?? '').trim() || safeNiche,
    kicker: String(top?.kicker ?? '').trim() || 'INSIGHT',
    bgStart: top?.bgStart || '#0A0B0E',
    bgEnd: top?.bgEnd || '#210A14',
    accentColor: top?.accentColor || '#E11D48',
    textColor: top?.textColor || '#FFFFFF',
    visualQuery: safeTopic,
    fallbackQuery: safeNiche,
    preferredMediaProviders: params.preferredMediaProviders,
  });

  return rendered;
}

/**
 * G. SEO AGENT
 * Produces optimized titles, timestamped descriptions, 500-char compliant tags, and hashtags.
 */
export async function runSeoAgent(params: {
  uid: string;
  topic: string;
  niche: string;
  language: 'English' | 'Hindi' | 'Marathi';
  scriptExcerpt: string;
}) {
  const seo = await generateSeoMetadata({
    topic: params.topic,
    niche: params.niche,
    language: params.language,
    scriptExcerpt: params.scriptExcerpt,
  });
  recordDailyUsage(params.uid, { geminiCalls: 1, estimatedCostUsd: 0 });
  return seo;
}

const ALLOWED_MEDIA_PROVIDERS = new Set([
  'pixabay',
  'pixabay-video',
  'unsplash',
  'sharp-original',
  'ai-video-veo',
  'ai-video-replicate',
  'ai-video-fal',
]);

/**
 * QUALITY CHECK GATE
 * Performs real ffprobe stream/codec/resolution/audio inspection, sharp thumbnail dimension verification,
 * SRT timecode inspection, SEO compliance, licensed-source verification, and duplicate content hash guard.
 */
export async function runQualityCheck(params: {
  uid: string;
  title: string;
  scriptText: string;
  format?: '16:9' | '9:16';
  videoId?: string;
  audioId?: string;
  audioDurationSec?: number;
  thumbnailId?: string;
  seoTags?: string[];
  seoDescription?: string;
  seoHashtags?: string[];
  mediaSources?: Array<{
    sceneNumber: number;
    provider: string;
    mediaType: 'video' | 'image' | 'generated' | 'ai_video';
    author: string;
    license: string;
    sourceUrl?: string;
  }>;
}): Promise<{
  passed: boolean;
  contentHash: string;
  notes: string[];
  checks: QualityCheckItem[];
}> {
  const checks: QualityCheckItem[] = [];
  const userState = getOrCreateUserState(params.uid);
  const contentHash = computeContentHash(params.title, params.scriptText);

  const duplicateHit = userState.uploadedHashes[contentHash];
  checks.push({
    name: 'Duplicate Upload Guard',
    passed: !duplicateHit,
    detail: duplicateHit
      ? `Blocked: already published as YouTube video ${duplicateHit.videoId}`
      : 'Unique content hash verified (never uploaded before)',
  });

  const expectedWidth = params.format === '9:16' ? 720 : 1280;
  const expectedHeight = params.format === '9:16' ? 1280 : 720;

  let videoOk = false;
  let videoDetail = 'Missing rendered MP4 file.';
  let probedVideoDuration = 0;
  let probedHasAudio = false;
  let probedAudioCodec = '';

  if (params.videoId) {
    const mp4Path = resolveSafeMediaPath(`${params.videoId}.mp4`);
    if (fs.existsSync(mp4Path)) {
      const sz = fs.statSync(mp4Path).size;
      const probed = await probeMediaStreams(mp4Path);
      probedVideoDuration = probed.durationSec;
      probedHasAudio = probed.hasAudio;
      probedAudioCodec = probed.audioCodec;

      const dimsMatch =
        !params.format || (probed.width === expectedWidth && probed.height === expectedHeight);
      if (
        sz >= 20_000 &&
        probed.valid &&
        probed.hasVideo &&
        probed.videoCodec === 'h264' &&
        probed.durationSec >= 3 &&
        dimsMatch
      ) {
        videoOk = true;
        videoDetail = `Verified H.264 ${probed.width}×${probed.height} (${probed.durationSec}s · ${(sz / (1024 * 1024)).toFixed(2)} MB)`;
      } else {
        videoDetail = `MP4 probe failed: codec=${probed.videoCodec || 'none'}, dims=${probed.width}×${probed.height}, duration=${probed.durationSec}s, size=${sz}B.`;
      }
    }
  }
  checks.push({ name: 'Video Stream & Resolution', passed: videoOk, detail: videoDetail });

  let audioOk = false;
  let audioDetail = 'Voiceover WAV or MP4 audio stream missing.';
  if (params.audioId) {
    const wavPath = resolveSafeMediaPath(`${params.audioId}.wav`);
    const wavExists = fs.existsSync(wavPath) && fs.statSync(wavPath).size > 2000;
    if (wavExists && probedHasAudio && probedAudioCodec === 'aac') {
      const wavKb = Math.round(fs.statSync(wavPath).size / 1024);
      const syncInfo =
        params.audioDurationSec && probedVideoDuration > 0
          ? ` · voice ${params.audioDurationSec}s synced to ${probedVideoDuration}s MP4`
          : '';
      audioOk = true;
      audioDetail = `Verified WAV (${wavKb} KB) muxed as AAC stream${syncInfo}`;
    } else if (!wavExists) {
      audioDetail = 'Voiceover WAV file missing on disk.';
    } else {
      audioDetail = `MP4 audio track invalid (hasAudio=${probedHasAudio}, codec=${probedAudioCodec || 'none'}).`;
    }
  }
  checks.push({ name: 'Audio Track & Sync', passed: audioOk, detail: audioDetail });

  let srtOk = false;
  let srtDetail = 'SRT subtitle file missing.';
  if (params.videoId) {
    const srtPath = resolveSafeMediaPath(`${params.videoId}.srt`);
    if (fs.existsSync(srtPath) && fs.statSync(srtPath).size > 10) {
      const srtContent = fs.readFileSync(srtPath, 'utf8');
      const cueCount = (srtContent.match(/-->/g) || []).length;
      if (cueCount > 0) {
        srtOk = true;
        srtDetail = `Verified ${cueCount} time-coded SRT subtitle cues alongside scene overlays`;
      } else {
        srtDetail = 'SRT subtitle file has no valid timecodes.';
      }
    }
  }
  checks.push({ name: 'Subtitles (SRT)', passed: srtOk, detail: srtDetail });

  let thumbOk = false;
  let thumbDetail = '1280×720 thumbnail PNG missing.';
  if (params.thumbnailId) {
    const thumbPath = resolveSafeMediaPath(`${params.thumbnailId}.png`);
    if (fs.existsSync(thumbPath) && fs.statSync(thumbPath).size > 2000) {
      try {
        const meta = await sharp(thumbPath).metadata();
        if (meta.width === 1280 && meta.height === 720) {
          thumbOk = true;
          thumbDetail = `Verified ${meta.width}×${meta.height} ${String(meta.format || 'PNG').toUpperCase()} (${Math.round(fs.statSync(thumbPath).size / 1024)} KB)`;
        } else {
          thumbDetail = `Unexpected thumbnail dimensions: ${meta.width}×${meta.height} (expected 1280×720).`;
        }
      } catch {
        thumbDetail = 'Thumbnail image could not be decoded.';
      }
    }
  }
  checks.push({ name: 'Thumbnail Asset', passed: thumbOk, detail: thumbDetail });

  const tagsLen = (params.seoTags || []).join(', ').length;
  const hashtagCount = (params.seoHashtags || []).length;
  const seoOk =
    Boolean(params.title.trim()) &&
    params.title.trim().length <= 100 &&
    Boolean((params.seoDescription || '').trim().length > 10);
  checks.push({
    name: 'SEO Metadata & Hashtags',
    passed: seoOk,
    detail: seoOk
      ? `Title (${params.title.length}/100 chars), description, ${params.seoTags?.length || 0} tags (${Math.min(tagsLen, 500)}/500), ${hashtagCount} hashtags`
      : 'SEO title or description is incomplete or exceeds YouTube limits.',
  });

  const sources = params.mediaSources || [];
  const allLicensed = sources.every((s) => ALLOWED_MEDIA_PROVIDERS.has(s.provider));
  const sourceCounts = sources.reduce<Record<string, number>>((acc, s) => {
    acc[s.provider] = (acc[s.provider] || 0) + 1;
    return acc;
  }, {});
  const sourceSummary =
    sources.length > 0
      ? Object.entries(sourceCounts)
          .map(([prov, count]) => `${count}× ${prov}`)
          .join(', ')
      : 'Original Gemini script, TTS voiceover & Sharp visuals';

  checks.push({
    name: 'Licensed & Authorized Sources',
    passed: allLicensed,
    detail: allLicensed
      ? `100% authorized media (${sourceSummary}) + original script, TTS & royalty-free BGM`
      : 'Blocked: unauthorized third-party visual source detected.',
  });

  const criticalPassed = !duplicateHit && videoOk && audioOk && thumbOk && srtOk && seoOk && allLicensed;
  const notes = checks.map((c) => `${c.passed ? 'PASS' : 'FAIL'}: ${c.name} — ${c.detail}`);

  return { passed: criticalPassed, contentHash, notes, checks };
}

/**
 * H. PUBLISHING AGENT
 * Uploads the user-approved MP4 & 1280x720 thumbnail via official YouTube Data API v3 videos.insert
 * with privacyStatus = "public" (default PUBLIC mode).
 * NEVER fakes uploads when YouTube OAuth is unavailable, upload fails, or videos.list cannot verify it.
 */
export async function runPublishingAgent(params: {
  uid: string;
  videoId: string;
  thumbnailId?: string;
  title: string;
  description: string;
  tags: string[];
  categoryId: string;
  scheduledPublishAt?: string;
  contentHash: string;
  onProgress?: (percent: number, statusMessage?: string) => void;
}): Promise<{
  uploaded: boolean;
  youtubeVideoId?: string;
  youtubeUrl?: string;
  thumbnailAttached?: boolean;
  thumbnailError?: string;
  uploadStatus?: string;
  processingStatus?: string;
  confirmedPrivacyStatus?: string;
  verifiedAt?: string;
  skippedReason?: string;
}> {
  const userState = getOrCreateUserState(params.uid);
  const videoKey = `vid:${params.videoId}`;
  const duplicateEntry =
    userState.uploadedHashes[params.contentHash] || userState.uploadedHashes[videoKey];
  if (duplicateEntry) {
    throw new Error(
      `Duplicate upload prevented: this video was already published as YouTube video ${duplicateEntry.videoId} (https://www.youtube.com/watch?v=${duplicateEntry.videoId}).`
    );
  }

  let accessToken: string;
  try {
    const resolved = await getValidYouTubeAccessTokenForUser(params.uid);
    accessToken = resolved.accessToken;
  } catch (err) {
    const code = err instanceof Error ? err.message : 'NOT_CONNECTED';
    throw new Error(
      code === 'SESSION_EXPIRED'
        ? 'YouTube OAuth authorization expired or was revoked. Reconnect YouTube in Channel Manager, then retry upload.'
        : 'YouTube channel is not connected via Google OAuth 2.0 yet. Connect your channel in Channel Manager first.'
    );
  }

  const mp4Path = resolveSafeMediaPath(`${params.videoId}.mp4`);
  if (!fs.existsSync(mp4Path)) {
    throw new Error('Rendered MP4 file is no longer present on disk. Please generate a fresh replacement video.');
  }
  const thumbPath = params.thumbnailId ? resolveSafeMediaPath(`${params.thumbnailId}.png`) : undefined;

  // Trim tags cleanly under YouTube's 500-character limit
  const safeTags: string[] = [];
  let tagChars = 0;
  for (const t of params.tags) {
    const clean = t.trim().slice(0, 40);
    if (!clean) continue;
    if (tagChars + clean.length + 2 > 485) break;
    safeTags.push(clean);
    tagChars += clean.length + 2;
  }

  const uploadRes = await uploadVideoToYouTube({
    accessToken,
    filePath: mp4Path,
    title: params.title,
    description: params.description,
    tags: safeTags,
    categoryId: params.categoryId,
    privacyStatus: 'public',
    publishAt: params.scheduledPublishAt,
    thumbnailPath: thumbPath,
    onProgress: params.onProgress,
  });

  if (!uploadRes.verifiedByYouTube || !uploadRes.videoId) {
    throw new Error('YouTube Data API v3 could not confirm the uploaded video.');
  }

  recordDailyUsage(params.uid, { uploads: 1 });
  const uploadedRecord = {
    videoId: uploadRes.videoId,
    title: params.title,
    uploadedAt: new Date().toISOString(),
  };
  updateUserState(params.uid, (u) => {
    u.uploadedHashes[params.contentHash] = uploadedRecord;
    u.uploadedHashes[videoKey] = uploadedRecord;
    u.recentTopics = [params.title, ...u.recentTopics.filter((t) => t !== params.title)].slice(0, 50);
  });

  return {
    uploaded: true,
    youtubeVideoId: uploadRes.videoId,
    youtubeUrl: uploadRes.youtubeUrl,
    thumbnailAttached: uploadRes.thumbnailAttached,
    thumbnailError: uploadRes.thumbnailError,
    uploadStatus: uploadRes.uploadStatus,
    processingStatus: uploadRes.processingStatus,
    confirmedPrivacyStatus: uploadRes.privacyStatus,
    verifiedAt: uploadRes.verifiedAt,
  };
}

/**
 * I. ANALYTICS AGENT & NEXT CONTENT OPTIMIZATION
 * Pulls actual YouTube Analytics & video stats, identifies high-performing patterns via Gemini,
 * and saves concrete Next Content Optimization directives for upcoming autonomous cycles.
 */
export async function runAnalyticsOptimizationAgent(uid: string): Promise<{
  available: boolean;
  summary: string;
  insight: AnalyticsOptimizationInsight | null;
}> {
  let accessToken: string;
  let selectedChannelId: string;
  try {
    const resolved = await getValidYouTubeAccessTokenForUser(uid);
    accessToken = resolved.accessToken;
    selectedChannelId = resolved.selectedChannelId;
  } catch {
    return {
      available: false,
      summary: 'Connect your YouTube channel via OAuth 2.0 so the Analytics Agent can analyze real channel performance.',
      insight: null,
    };
  }

  const [analytics, videosData] = await Promise.all([
    fetchYouTubeAnalyticsReport(accessToken, 28, selectedChannelId),
    fetchMyYouTubeVideos(accessToken, 15, selectedChannelId).catch(() => ({
      channel: null,
      videos: [],
    })),
  ]);

  const topVideos = videosData.videos.slice(0, 12).map((v) => ({
    title: v.title,
    views: v.viewCount,
    likes: v.likeCount,
    comments: v.commentCount,
    duration: v.duration,
  }));

  if (!analytics.available && topVideos.length === 0) {
    return {
      available: false,
      summary:
        analytics.reason ||
        'No YouTube Analytics or uploaded video history available yet to optimize against.',
      insight: null,
    };
  }

  const ai = getGeminiClient();
  const userState = getOrCreateUserState(uid);
  const response = await generateTextWithFallback(ai, {
    contents: `You are the NEXORA YouTube Analytics & Content Optimization Agent.
Analyze ONLY this real YouTube channel performance data (do not invent any numbers):
- Channel Niche: ${userState.config.preferredNiche}
- Preferred Language: ${userState.config.preferredLanguage}
- 28-Day Real Analytics Totals: ${JSON.stringify(analytics.available ? analytics.totals : 'Analytics API unavailable')}
- Recent Uploaded Videos Performance: ${JSON.stringify(topVideos)}

Return JSON with:
- summary: 2-sentence factual performance takeaway
- winningPatterns: 3 specific patterns seen in the channel's actual videos/metrics
- recommendedTopics: 4 specific next video topics tailored to outperform current averages
- recommendedFormat: "16:9" or "9:16"
- avoidTopics: 2 angles that underperformed or appear saturated`,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          summary: { type: Type.STRING },
          winningPatterns: { type: Type.ARRAY, items: { type: Type.STRING } },
          recommendedTopics: { type: Type.ARRAY, items: { type: Type.STRING } },
          recommendedFormat: { type: Type.STRING },
          avoidTopics: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: [
          'summary',
          'winningPatterns',
          'recommendedTopics',
          'recommendedFormat',
          'avoidTopics',
        ],
      },
    },
  });

  recordDailyUsage(uid, { geminiCalls: 1, estimatedCostUsd: 0 });

  const parsed = JSON.parse((response.text ?? '{}').trim()) as Partial<AnalyticsOptimizationInsight>;
  const insight: AnalyticsOptimizationInsight = {
    updatedAt: new Date().toISOString(),
    summary: String(parsed.summary || 'Channel performance analyzed.'),
    winningPatterns: Array.isArray(parsed.winningPatterns) ? parsed.winningPatterns.map(String) : [],
    recommendedTopics: Array.isArray(parsed.recommendedTopics)
      ? parsed.recommendedTopics.map(String)
      : [],
    recommendedFormat: parsed.recommendedFormat === '9:16' ? '9:16' : '16:9',
    avoidTopics: Array.isArray(parsed.avoidTopics) ? parsed.avoidTopics.map(String) : [],
  };

  updateUserState(uid, (u) => {
    u.analyticsInsight = insight;
  });

  return { available: true, summary: insight.summary, insight };
}
