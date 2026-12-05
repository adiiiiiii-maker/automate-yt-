import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import crypto from 'crypto';
import fs from 'fs';
import { ensureMediaDir, probeAudioDuration, resolveSafeMediaPath } from './media.ts';

// Free-tier Gemini models (no paid API key required)
export const GEMINI_TEXT_MODEL = 'gemini-4-hydrogen';
export const GEMINI_TEXT_FALLBACK_MODEL = 'gemini-3.1-flash-lite';
export const GEMINI_TTS_MODEL = 'gemini-3.8-flash-lite-tts';

export function isGeminiConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim();
  return Boolean(key && key !== 'MY_GEMINI_API_KEY');
}

export function getGeminiClient(apiVersion?: string): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Add your Gemini API key in Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    ...(apiVersion ? { apiVersion } : {}),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isRetryableGeminiError(err: unknown): boolean {
  const raw = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    raw.includes('503') ||
    raw.includes('unavailable') ||
    raw.includes('high demand') ||
    raw.includes('429') ||
    raw.includes('resource_exhausted') ||
    raw.includes('502') ||
    raw.includes('504') ||
    raw.includes('econnreset') ||
    raw.includes('fetch failed') ||
    raw.includes('timed out') ||
    raw.includes('timeout')
  );
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export async function withGeminiRetry<T>(fn: () => Promise<T>, maxAttempts = 2): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt >= maxAttempts || !isRetryableGeminiError(err)) {
        throw err;
      }
      const backoffMs = 600 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 250);
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
    }
  }
  throw lastErr;
}

export async function generateTextWithFallback(
  ai: GoogleGenAI,
  request: {
    contents: string;
    config?: Record<string, unknown>;
  }
) {
  try {
    return await withTimeout(
      ai.models.generateContent({
        model: GEMINI_TEXT_MODEL,
        contents: request.contents,
        config: request.config,
      }),
      15_000,
      `Gemini primary (${GEMINI_TEXT_MODEL})`
    );
  } catch (err) {
    if (!isRetryableGeminiError(err)) {
      throw err;
    }
    return await withGeminiRetry(
      () =>
        withTimeout(
          ai.models.generateContent({
            model: GEMINI_TEXT_FALLBACK_MODEL,
            contents: request.contents,
            config: request.config,
          }),
          25_000,
          `Gemini fallback (${GEMINI_TEXT_FALLBACK_MODEL})`
        ),
      2
    );
  }
}

export function formatGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('GEMINI_API_KEY is not configured')) {
    return { status: 503, message: raw };
  }
  if (raw.includes('PERMISSION_DENIED') || raw.includes('API_KEY_INVALID') || raw.includes('403')) {
    return {
      status: 403,
      message: 'Gemini API key was rejected. Please verify your GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return {
      status: 429,
      message: 'Gemini API rate limit reached. Please wait a moment and try again.',
    };
  }
  if (raw.includes('UNAVAILABLE') || raw.includes('503')) {
    return {
      status: 503,
      message: 'Gemini is temporarily experiencing high demand. Please retry in a few seconds.',
    };
  }
  if (raw.includes('NOT_FOUND') || raw.includes('404')) {
    return {
      status: 404,
      message: `Requested Gemini model was unavailable: ${raw}`,
    };
  }
  return { status: 500, message: raw || 'Gemini request failed.' };
}

function extractJsonBlock(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) {
    return fenced[1].trim();
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

export async function runContentResearch(params: {
  niche: string;
  language: string;
  focusQuery?: string;
}) {
  const ai = getGeminiClient();
  const prompt = `You are a YouTube growth strategist and content researcher.
Research current, real-world trending topics on YouTube and across the web for:
- Niche: "${params.niche}"
- Target Language: "${params.language}"
${params.focusQuery ? `- Specific Focus: "${params.focusQuery}"` : ''}

Use Google Search grounding to find real recent developments and audience demand.
Return ONLY valid JSON (no markdown commentary outside JSON) with this exact structure:
{
  "summary": "2-3 sentence executive niche brief",
  "competitionLevel": "Low" | "Medium" | "High",
  "competitionAnalysis": "Concise analysis of incumbent creators, saturation, and open content gaps",
  "trendingTopics": [
    { "topic": "...", "trendMomentum": "Rising fast / Steady / Breakout", "searchIntent": "Informational / Comparison / Tutorial / News", "angle": "Unique framing for YouTube" }
  ],
  "videoIdeas": [
    { "title": "...", "format": "16:9" | "9:16", "hookAngle": "First 5-second visual/verbal hook", "estimatedRetentionDriver": "Why viewers keep watching" }
  ],
  "keywords": [
    { "keyword": "...", "intent": "Informational / Commercial / Discovery", "competition": "Low" | "Medium" | "High" }
  ],
  "suggestedTitles": ["5-7 high-CTR YouTube titles written in ${params.language}"]
}
Provide 5 trendingTopics, 6 videoIdeas, 10 keywords, and 6 suggestedTitles.`;

  let rawText = '';
  let sources: { title: string; uri: string }[] = [];

  try {
    const response = await generateTextWithFallback(ai, {
      contents: prompt,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        tools: [{ googleSearch: {} }],
      },
    });
    rawText = response.text ?? '';
    const groundingChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
    sources = groundingChunks
      .map((chunk) => ({
        title: chunk.web?.title || chunk.web?.uri || '',
        uri: chunk.web?.uri || '',
      }))
      .filter((s) => Boolean(s.uri))
      .slice(0, 8);
  } catch (searchErr) {
    const msg = searchErr instanceof Error ? searchErr.message : String(searchErr);
    if (
      msg.includes('429') ||
      msg.includes('RESOURCE_EXHAUSTED') ||
      msg.includes('googleSearch') ||
      msg.includes('503') ||
      msg.includes('UNAVAILABLE')
    ) {
      const fallbackResp = await generateTextWithFallback(ai, {
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
        },
      });
      rawText = fallbackResp.text ?? '';
    } else {
      throw searchErr;
    }
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(extractJsonBlock(rawText));
  } catch {
    // Fallback structured conversion pass using responseSchema so the UI always receives crisp JSON
    const structured = await generateTextWithFallback(ai, {
      contents: `Convert this YouTube niche research report into clean JSON:\n\n${rawText}`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summary: { type: Type.STRING },
            competitionLevel: { type: Type.STRING },
            competitionAnalysis: { type: Type.STRING },
            trendingTopics: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  topic: { type: Type.STRING },
                  trendMomentum: { type: Type.STRING },
                  searchIntent: { type: Type.STRING },
                  angle: { type: Type.STRING },
                },
              },
            },
            videoIdeas: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  format: { type: Type.STRING },
                  hookAngle: { type: Type.STRING },
                  estimatedRetentionDriver: { type: Type.STRING },
                },
              },
            },
            keywords: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  keyword: { type: Type.STRING },
                  intent: { type: Type.STRING },
                  competition: { type: Type.STRING },
                },
              },
            },
            suggestedTitles: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
          },
        },
      },
    });
    parsed = JSON.parse((structured.text ?? '{}').trim());
  }

  const normalizeCompetition = (val: unknown): 'Low' | 'Medium' | 'High' => {
    const s = String(val || '').toLowerCase();
    if (s.includes('low')) return 'Low';
    if (s.includes('high')) return 'High';
    return 'Medium';
  };

  return {
    niche: params.niche,
    language: params.language,
    summary: String(parsed.summary || 'Research complete.'),
    competitionLevel: normalizeCompetition(parsed.competitionLevel),
    competitionAnalysis: String(parsed.competitionAnalysis || ''),
    trendingTopics: Array.isArray(parsed.trendingTopics) ? parsed.trendingTopics : [],
    videoIdeas: Array.isArray(parsed.videoIdeas) ? parsed.videoIdeas : [],
    keywords: Array.isArray(parsed.keywords)
      ? parsed.keywords.map((k: Record<string, unknown>) => ({
          keyword: String(k.keyword || ''),
          intent: String(k.intent || 'Discovery'),
          competition: normalizeCompetition(k.competition),
        }))
      : [],
    suggestedTitles: Array.isArray(parsed.suggestedTitles)
      ? parsed.suggestedTitles.map(String)
      : [],
    sources,
  };
}

export async function generateYouTubeScript(params: {
  topic: string;
  niche: string;
  language: string;
  durationLabel: string;
  style: string;
  format: '16:9' | '9:16';
}) {
  const ai = getGeminiClient();
  const sceneTarget = params.format === '9:16' ? '5 to 6 punchy vertical scenes' : '6 to 8 structured scenes';

  const response = await generateTextWithFallback(ai, {
    contents: `Create a production-ready YouTube video script in ${params.language}.
Topic: ${params.topic}
Niche: ${params.niche || 'General'}
Target Duration: ${params.durationLabel}
Content Style: ${params.style}
Video Format: ${params.format}

Requirements:
- Write natural, engaging spoken narration strictly in ${params.language} (use authentic Devanagari script if Hindi or Marathi is selected).
- Start with an irresistible 5-second hook that stops scrolling.
- Follow with a crisp introduction setting up viewer stakes.
- Break the body into ${sceneTarget}, each with realistic durationSec, scene heading, exact spoken narration, concise visual direction (original visuals, never referencing copyrighted clips), and short onScreenText caption (under 9 words).
- End with an authentic outro and subscribe/comment CTA.
- Combine all spoken text cleanly into fullNarration (no stage directions or brackets inside fullNarration so it can be read directly by TTS).`,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          hook: { type: Type.STRING },
          introduction: { type: Type.STRING },
          scenes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                sceneNumber: { type: Type.INTEGER },
                timestamp: { type: Type.STRING },
                durationSec: { type: Type.INTEGER },
                heading: { type: Type.STRING },
                narration: { type: Type.STRING },
                visualCue: { type: Type.STRING },
                onScreenText: { type: Type.STRING },
              },
              required: [
                'sceneNumber',
                'timestamp',
                'durationSec',
                'heading',
                'narration',
                'visualCue',
                'onScreenText',
              ],
            },
          },
          outroCta: { type: Type.STRING },
          fullNarration: { type: Type.STRING },
        },
        required: ['title', 'hook', 'introduction', 'scenes', 'outroCta', 'fullNarration'],
      },
    },
  });

  let rawData: Record<string, unknown> = {};
  try {
    rawData = JSON.parse(extractJsonBlock(response.text ?? '{}')) as Record<string, unknown>;
  } catch {
    rawData = {};
  }

  return normalizeGeneratedScript(rawData, {
    topic: params.topic,
    niche: params.niche,
    language: params.language,
    durationLabel: params.durationLabel,
    style: params.style,
  });
}

export interface NormalizedScriptScene {
  sceneNumber: number;
  timestamp: string;
  durationSec: number;
  heading: string;
  narration: string;
  visualCue: string;
  onScreenText: string;
}

export interface NormalizedScriptData {
  title: string;
  language: string;
  durationLabel: string;
  style: string;
  hook: string;
  introduction: string;
  scenes: NormalizedScriptScene[];
  outroCta: string;
  fullNarration: string;
}

function parseDurationFromTimestamp(timestamp: string): number | null {
  const matches = Array.from(timestamp.matchAll(/(\d{1,2}):(\d{2})/g));
  if (matches.length >= 2) {
    const startSec = Number(matches[0][1]) * 60 + Number(matches[0][2]);
    const endSec = Number(matches[1][1]) * 60 + Number(matches[1][2]);
    const diff = endSec - startSec;
    if (Number.isFinite(diff) && diff >= 2 && diff <= 30) {
      return diff;
    }
  }
  return null;
}

function splitNarrationIntoSegments(fullNarration: string, count: number): string[] {
  const clean = fullNarration.replace(/\s+/g, ' ').trim();
  if (!clean || count <= 0) return [];
  const sentences = clean
    .split(/(?<=[.!?।])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (sentences.length >= count) {
    const out: string[] = [];
    for (let i = 0; i < count; i++) {
      const start = Math.floor((i * sentences.length) / count);
      const end = Math.floor(((i + 1) * sentences.length) / count);
      out.push(sentences.slice(start, Math.max(start + 1, end)).join(' '));
    }
    return out;
  }
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const start = Math.floor((i * words.length) / count);
    const end = Math.floor(((i + 1) * words.length) / count);
    out.push(words.slice(start, Math.max(start + 1, end)).join(' '));
  }
  return out;
}

export function normalizeGeneratedScript(
  raw: Record<string, unknown> | null | undefined,
  defaults: {
    topic?: string;
    niche?: string;
    language?: string;
    durationLabel?: string;
    style?: string;
  }
): NormalizedScriptData {
  const src = raw && typeof raw === 'object' ? raw : {};
  const fallbackTopic = String(defaults.topic || defaults.niche || 'YouTube Video').trim() || 'YouTube Video';
  const fallbackNiche = String(defaults.niche || fallbackTopic).trim() || fallbackTopic;
  const title = String(src.title ?? '').trim() || fallbackTopic;
  const hook = String(src.hook ?? '').trim() || title;
  const introduction = String(src.introduction ?? '').trim();
  const outroCta = String(src.outroCta ?? '').trim() || 'Subscribe for more insights.';
  const rawFullNarration = String(src.fullNarration ?? '').trim();

  const rawScenes = Array.isArray(src.scenes)
    ? src.scenes.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    : [];

  const narrationPool = rawFullNarration || [hook, introduction].filter(Boolean).join(' ').trim() || title;
  const fallbackSegments = splitNarrationIntoSegments(narrationPool, Math.max(rawScenes.length, 2));

  let scenes: NormalizedScriptScene[] = rawScenes.map((item, idx) => {
    const timestamp = String(item.timestamp ?? '').trim() || `0:${String(idx * 5).padStart(2, '0')}`;
    const rawDur = Number(item.durationSec);
    const parsedDur = parseDurationFromTimestamp(timestamp);
    const durationSec = Math.max(
      3,
      Math.min(20, Number.isFinite(rawDur) && rawDur > 0 ? Math.round(rawDur) : parsedDur ?? 5)
    );
    const visualCue = String(item.visualCue ?? '').trim();
    const rawHeading = String(item.heading ?? '').trim();
    const rawOnScreenText = String(item.onScreenText ?? '').trim();
    const rawNarration = String(item.narration ?? '').trim();

    const narration =
      rawNarration ||
      fallbackSegments[idx] ||
      rawOnScreenText ||
      rawHeading ||
      visualCue ||
      title;
    const heading =
      rawHeading ||
      rawOnScreenText ||
      (idx === 0 ? 'Opening Hook' : `Scene ${idx + 1}`);
    const onScreenText =
      rawOnScreenText ||
      rawHeading ||
      narration.split(/\s+/).slice(0, 7).join(' ') ||
      heading;

    return {
      sceneNumber: Number.isFinite(Number(item.sceneNumber)) && Number(item.sceneNumber) > 0
        ? Math.round(Number(item.sceneNumber))
        : idx + 1,
      timestamp,
      durationSec,
      heading,
      narration,
      visualCue: visualCue || `${heading} ${fallbackNiche}`.trim(),
      onScreenText,
    };
  });

  if (scenes.length === 0) {
    scenes = [
      {
        sceneNumber: 1,
        timestamp: '0:00',
        durationSec: 5,
        heading: 'Opening Hook',
        narration: hook,
        visualCue: `${fallbackNiche} studio opening`,
        onScreenText: title.slice(0, 56),
      },
      {
        sceneNumber: 2,
        timestamp: '0:05',
        durationSec: 6,
        heading: 'Core Breakdown',
        narration: introduction || fallbackSegments[1] || `Key insights on ${fallbackTopic}.`,
        visualCue: `${fallbackNiche} editorial breakdown`,
        onScreenText: `Key Insights: ${fallbackNiche}`.slice(0, 56),
      },
    ];
  }

  const fullNarration =
    rawFullNarration ||
    [hook, introduction, ...scenes.map((s) => s.narration), outroCta]
      .map((part) => part.trim())
      .filter(Boolean)
      .join(' ');

  return {
    title,
    language: String(src.language ?? defaults.language ?? 'English').trim() || 'English',
    durationLabel: String(src.durationLabel ?? defaults.durationLabel ?? '60 seconds').trim() || '60 seconds',
    style: String(src.style ?? defaults.style ?? 'Documentary Explainer').trim() || 'Documentary Explainer',
    hook,
    introduction,
    scenes,
    outroCta,
    fullNarration,
  };
}

function buildWavFromPcm16(pcmBuffer: Buffer, sampleRate = 24000, channels = 1): Buffer {
  const byteRate = sampleRate * channels * 2;
  const blockAlign = channels * 2;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmBuffer.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(16, 34); // 16-bit
  header.write('data', 36);
  header.writeUInt32LE(pcmBuffer.length, 40);
  return Buffer.concat([header, pcmBuffer]);
}

export async function generateVoiceNarration(params: {
  text: string;
  language: string;
  voiceName: string;
  stylePrompt: string;
}) {
  // Gemini 3.8 TTS requires v1beta for speechConfig/speechMetadata
  const ai = getGeminiClient('v1beta');
  ensureMediaDir();

  const allowedVoices = new Set(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']);
  const safeVoice = allowedVoices.has(params.voiceName) ? params.voiceName : 'Kore';

  // Cap text cleanly for fast single-pass unary TTS generation
  const cleanText = params.text.trim().slice(0, 4500);
  if (!cleanText) {
    throw new Error('Narration text cannot be empty.');
  }

  const styleDirection = `${params.stylePrompt || 'Clear, engaging YouTube narrator'} speaking naturally in ${params.language}`;

  let response;
  try {
    response = await withGeminiRetry(() =>
      ai.models.generateContent({
        model: GEMINI_TTS_MODEL,
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: cleanText,
                speechMetadata: {
                  style: styleDirection,
                },
              },
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: safeVoice,
              },
            },
          },
        },
      })
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Fallback if upstream endpoint rejects speechMetadata field
    if (msg.includes('speechMetadata') || msg.includes('INVALID_ARGUMENT')) {
      response = await withGeminiRetry(() =>
        ai.models.generateContent({
          model: GEMINI_TTS_MODEL,
          contents: [
            {
              role: 'user',
              parts: [{ text: `Speak in ${params.language} (${styleDirection}): ${cleanText}` }],
            },
          ],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: safeVoice,
                },
              },
            },
          },
        })
      );
    } else {
      throw err;
    }
  }

  const inlinePart = response.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
  const base64Audio = inlinePart?.data;
  if (!base64Audio) {
    throw new Error('Gemini TTS did not return audio data. Please try shorter text or another voice.');
  }

  const rawAudioBuffer = Buffer.from(base64Audio, 'base64');
  // Unary gemini-3.8-flash-lite-tts returns a complete RIFF WAV file; wrap with WAV header only if raw L16 PCM is returned
  const isAlreadyWav = rawAudioBuffer.length >= 4 && rawAudioBuffer.subarray(0, 4).toString('ascii') === 'RIFF';
  const wavBuffer = isAlreadyWav ? rawAudioBuffer : buildWavFromPcm16(rawAudioBuffer, 24000, 1);

  const audioId = `aud_${crypto.randomBytes(8).toString('hex')}`;
  const wavPath = resolveSafeMediaPath(`${audioId}.wav`);
  fs.writeFileSync(wavPath, wavBuffer);

  const probedDuration = await probeAudioDuration(wavPath);
  const estimatedDuration = probedDuration > 0 ? probedDuration : Math.max(1, wavBuffer.length / 48000);

  return {
    audioId,
    audioUrl: `/api/media/${audioId}.wav`,
    mimeType: 'audio/wav',
    sizeBytes: wavBuffer.length,
    durationEstimateSec: Number(estimatedDuration.toFixed(1)),
    language: params.language,
    voiceName: safeVoice,
  };
}

export async function generateThumbnailConcepts(params: {
  topic: string;
  niche: string;
  language: string;
}) {
  const ai = getGeminiClient();

  const response = await generateTextWithFallback(ai, {
    contents: `Design 3 distinct, high-CTR YouTube thumbnail concepts for:
Video Title/Topic: "${params.topic}"
Niche: "${params.niche || 'General'}"
Language: "${params.language}"

Rules:
- Headlines must be ultra-punchy (2 to 5 words max) for instant mobile readability.
- Pick cohesive, high-contrast dark studio color hex codes (bgStart, bgEnd, accentColor, textColor).
- Choose layout from strictly: "split-bold", "cinematic-center", "editorial-bar", "comparison-frame".`,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          concepts: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                headline: { type: Type.STRING },
                subheadline: { type: Type.STRING },
                kicker: { type: Type.STRING },
                bgStart: { type: Type.STRING },
                bgEnd: { type: Type.STRING },
                accentColor: { type: Type.STRING },
                textColor: { type: Type.STRING },
                layout: { type: Type.STRING },
                ctrRationale: { type: Type.STRING },
              },
            },
          },
        },
        required: ['concepts'],
      },
    },
  });

  const data = JSON.parse((response.text ?? '{"concepts":[]}').trim());
  return Array.isArray(data.concepts) ? data.concepts : [];
}

export async function generateSeoMetadata(params: {
  topic: string;
  scriptExcerpt?: string;
  niche: string;
  language: string;
}) {
  const ai = getGeminiClient();

  const response = await generateTextWithFallback(ai, {
    contents: `Generate a complete YouTube SEO optimization pack in ${params.language}.
Topic: "${params.topic}"
Niche: "${params.niche || 'General'}"
${params.scriptExcerpt ? `Script Excerpt:\n${params.scriptExcerpt.slice(0, 2000)}` : ''}

Include:
1. 5 high-CTR SEO titles (each under 70 characters)
2. A structured YouTube video description with hook paragraph, key takeaways, chapter timestamp placeholders, and subscribe CTA (under 3000 chars)
3. 18-24 targeted YouTube tags (total combined characters under 480)
4. 6 relevant hashtags starting with #
5. 8 keyword suggestions with searchIntent and competition ("Low" | "Medium" | "High")
6. 4 concrete thumbnail CTR recommendations`,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          titles: { type: Type.ARRAY, items: { type: Type.STRING } },
          description: { type: Type.STRING },
          tags: { type: Type.ARRAY, items: { type: Type.STRING } },
          hashtags: { type: Type.ARRAY, items: { type: Type.STRING } },
          keywords: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                keyword: { type: Type.STRING },
                searchIntent: { type: Type.STRING },
                competition: { type: Type.STRING },
              },
            },
          },
          thumbnailRecommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: [
          'titles',
          'description',
          'tags',
          'hashtags',
          'keywords',
          'thumbnailRecommendations',
        ],
      },
    },
  });

  return JSON.parse((response.text ?? '{}').trim());
}
