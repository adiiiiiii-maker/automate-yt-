import { execFile } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import { DATA_DIR } from './store.ts';

const execFileAsync = promisify(execFile);

export const MEDIA_DIR = path.resolve(
  process.env.NEXORA_MEDIA_DIR?.trim() || path.join(DATA_DIR, 'media')
);
const SAFE_FILENAME_RE = /^[a-zA-Z0-9_\-]+\.(mp4|wav|mp3|png|jpg|jpeg|srt)$/;
const DEFAULT_RETENTION_HOURS = Math.max(
  24,
  Number(process.env.MEDIA_RETENTION_HOURS) || 168
);

type ProtectedMediaResolver = () => Set<string>;
let protectedMediaResolver: ProtectedMediaResolver | null = null;

export function registerProtectedMediaResolver(resolver: ProtectedMediaResolver): void {
  protectedMediaResolver = resolver;
}

export function ensureMediaDir(): void {
  if (!fs.existsSync(MEDIA_DIR)) {
    fs.mkdirSync(MEDIA_DIR, { recursive: true, mode: 0o700 });
  }
}

export function resolveSafeMediaPath(filename: string): string {
  ensureMediaDir();
  if (!SAFE_FILENAME_RE.test(filename)) {
    throw new Error('Invalid media filename');
  }
  const resolved = path.resolve(MEDIA_DIR, filename);
  if (!resolved.startsWith(MEDIA_DIR + path.sep)) {
    throw new Error('Path traversal blocked');
  }
  return resolved;
}

export function cleanupExpiredMedia(maxAgeMs = DEFAULT_RETENTION_HOURS * 60 * 60 * 1000): void {
  try {
    ensureMediaDir();
    const protectedFiles = protectedMediaResolver ? protectedMediaResolver() : new Set<string>();
    const now = Date.now();
    for (const entry of fs.readdirSync(MEDIA_DIR)) {
      if (protectedFiles.has(entry)) continue;
      const fullPath = path.resolve(MEDIA_DIR, entry);
      if (!fullPath.startsWith(MEDIA_DIR + path.sep)) continue;
      const stat = fs.statSync(fullPath);
      if (now - stat.mtimeMs > maxAgeMs) {
        fs.rmSync(fullPath, { recursive: true, force: true });
      }
    }
  } catch {
    // Non-fatal cleanup error
  }
}

export async function checkFfmpegStatus(): Promise<{ available: boolean; version: string }> {
  try {
    const { stdout } = await execFileAsync('ffmpeg', ['-version'], { timeout: 5000 });
    const firstLine = stdout.split('\n')[0]?.trim() || 'FFmpeg installed';
    return { available: true, version: firstLine };
  } catch {
    return { available: false, version: '' };
  }
}

export async function probeAudioDuration(filePath: string): Promise<number> {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        filePath,
      ],
      { timeout: 10000 }
    );
    const parsed = parseFloat(stdout.trim());
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

export interface ProbedMediaStreams {
  valid: boolean;
  durationSec: number;
  hasVideo: boolean;
  hasAudio: boolean;
  videoCodec: string;
  audioCodec: string;
  width: number;
  height: number;
}

export async function probeMediaStreams(filePath: string): Promise<ProbedMediaStreams> {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'stream=codec_type,codec_name,width,height:format=duration',
        '-of',
        'json',
        filePath,
      ],
      { timeout: 10000 }
    );
    const parsed = JSON.parse(stdout) as {
      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        width?: number;
        height?: number;
      }>;
      format?: { duration?: string };
    };
    const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
    const videoStream = streams.find((s) => s.codec_type === 'video');
    const audioStream = streams.find((s) => s.codec_type === 'audio');
    const durationSec = Number(parseFloat(parsed.format?.duration || '0').toFixed(1));

    return {
      valid: Boolean(videoStream && durationSec > 0),
      durationSec: Number.isFinite(durationSec) ? durationSec : 0,
      hasVideo: Boolean(videoStream),
      hasAudio: Boolean(audioStream),
      videoCodec: String(videoStream?.codec_name || ''),
      audioCodec: String(audioStream?.codec_name || ''),
      width: Number(videoStream?.width || 0),
      height: Number(videoStream?.height || 0),
    };
  } catch {
    return {
      valid: false,
      durationSec: 0,
      hasVideo: false,
      hasAudio: false,
      videoCodec: '',
      audioCodec: '',
      width: 0,
      height: 0,
    };
  }
}

function formatSrtTime(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(Math.min(ms, 999)).padStart(3, '0')}`;
}

export interface RenderSceneInput {
  frameBase64: string; // Full PNG frame (still scene) OR transparent overlay PNG when videoClipPath is provided
  videoClipPath?: string; // Optional local Pixabay royalty-free MP4 clip confined to MEDIA_DIR
  durationSec: number;
  subtitle: string;
}

export interface RenderVideoRequest {
  scenes: RenderSceneInput[];
  format: '16:9' | '9:16';
  transition: 'fade' | 'wipeleft' | 'slideleft' | 'dissolve' | 'none';
  burnSubtitles: boolean;
  audioId?: string;
  uploadedVoicePath?: string;
  bgmPreset: 'none' | 'ambient_pad' | 'lo_fi_pulse' | 'cinematic_drone';
  uploadedBgmPath?: string;
  bgmVolume?: number;
  enableMotionEffects?: boolean;
  colorGrade?: 'studio' | 'cinematic' | 'vibrant' | 'none';
}

function buildSrtContent(scenes: RenderSceneInput[]): string {
  let cursor = 0;
  const blocks: string[] = [];
  scenes.forEach((scene, idx) => {
    const dur = Math.max(1.5, Math.min(60, Number(scene.durationSec) || 4));
    const text = (scene.subtitle || '').trim().replace(/\r?\n/g, ' ');
    if (text) {
      blocks.push(`${idx + 1}\n${formatSrtTime(cursor)} --> ${formatSrtTime(cursor + dur - 0.1)}\n${text}\n`);
    }
    cursor += dur;
  });
  return blocks.join('\n');
}

function getBgmExpression(preset: RenderVideoRequest['bgmPreset']): string | null {
  switch (preset) {
    case 'ambient_pad':
      // Soft Cmaj9 ambient pad (copyright-free procedural synthesis)
      return '0.18*sin(2*PI*130.81*t)+0.14*sin(2*PI*196.00*t)+0.12*sin(2*PI*246.94*t)+0.09*sin(2*PI*293.66*t)*(0.7+0.3*sin(2*PI*0.25*t))';
    case 'lo_fi_pulse':
      // Gentle rhythmic chord pulse
      return '(0.5+0.5*sin(2*PI*1.5*t))*(0.18*sin(2*PI*146.83*t)+0.14*sin(2*PI*220.00*t)+0.11*sin(2*PI*261.63*t))';
    case 'cinematic_drone':
      // Deep documentary atmospheric drone
      return '0.22*sin(2*PI*65.41*t)+0.15*sin(2*PI*98.00*t)+0.10*sin(2*PI*130.81*t)*(0.6+0.4*sin(2*PI*0.18*t))';
    default:
      return null;
  }
}

export async function renderVideoWithFFmpeg(req: RenderVideoRequest): Promise<{
  videoId: string;
  videoUrl: string;
  srtUrl: string;
  sizeBytes: number;
  durationSec: number;
  width: number;
  height: number;
  format: '16:9' | '9:16';
}> {
  ensureMediaDir();
  cleanupExpiredMedia();

  if (!Array.isArray(req.scenes) || req.scenes.length === 0 || req.scenes.length > 24) {
    throw new Error('Provide between 1 and 24 scenes to render.');
  }

  const jobId = `vid_${crypto.randomBytes(8).toString('hex')}`;
  const jobDir = path.resolve(MEDIA_DIR, jobId);
  if (!jobDir.startsWith(MEDIA_DIR + path.sep)) {
    throw new Error('Invalid render workspace path');
  }
  fs.mkdirSync(jobDir, { recursive: true });

  const width = req.format === '9:16' ? 720 : 1280;
  const height = req.format === '9:16' ? 1280 : 720;

  try {
    // 1. Write scene PNG frames (or transparent overlays when videoClipPath is supplied) into jobDir
    const preparedScenes: Array<{
      framePath: string;
      videoClipPath?: string;
    }> = [];
    const durations: number[] = [];

    for (let i = 0; i < req.scenes.length; i++) {
      const scene = req.scenes[i];
      const base64Clean = scene.frameBase64.replace(/^data:image\/(png|jpeg|jpg);base64,/, '');
      const buf = Buffer.from(base64Clean, 'base64');
      if (buf.length < 100 || buf.length > 12 * 1024 * 1024) {
        throw new Error(`Invalid frame payload for scene ${i + 1}`);
      }
      const framePath = path.resolve(jobDir, `scene_${String(i).padStart(3, '0')}.png`);
      fs.writeFileSync(framePath, buf);

      let validClipPath: string | undefined;
      if (scene.videoClipPath) {
        const resolvedClip = path.resolve(scene.videoClipPath);
        if (
          resolvedClip.startsWith(MEDIA_DIR + path.sep) &&
          fs.existsSync(resolvedClip) &&
          fs.statSync(resolvedClip).size > 10_000
        ) {
          validClipPath = resolvedClip;
        }
      }

      preparedScenes.push({ framePath, videoClipPath: validClipPath });
      durations.push(Math.max(2, Math.min(45, Number(scene.durationSec) || 4)));
    }

    // 2. Resolve optional voiceover audio and adjust scene durations if narration is longer
    let voicePath: string | null = null;
    if (req.uploadedVoicePath && fs.existsSync(req.uploadedVoicePath)) {
      voicePath = req.uploadedVoicePath;
    } else if (req.audioId) {
      const candidate = resolveSafeMediaPath(`${req.audioId}.wav`);
      if (fs.existsSync(candidate)) {
        voicePath = candidate;
      }
    }

    const totalSceneDurationInitial = durations.reduce((acc, d) => acc + d, 0);
    if (voicePath) {
      const voiceDur = await probeAudioDuration(voicePath);
      if (voiceDur > 1 && Math.abs(voiceDur - totalSceneDurationInitial) > 1.2) {
        const scale = (voiceDur + 0.6) / totalSceneDurationInitial;
        for (let i = 0; i < durations.length; i++) {
          durations[i] = Math.max(2, Number((durations[i] * scale).toFixed(2)));
        }
      }
    }

    // 3. Write SRT file for download & optional burn-in
    const srtFilename = `${jobId}.srt`;
    const srtPublicPath = resolveSafeMediaPath(srtFilename);
    const srtContent = buildSrtContent(
      req.scenes.map((s, idx) => ({ ...s, durationSec: durations[idx] }))
    );
    fs.writeFileSync(srtPublicPath, srtContent, 'utf-8');

    // 4. Build FFmpeg filtergraph (supports still frames AND Pixabay MP4 clips with PNG overlays)
    const ffmpegArgs: string[] = ['-y'];
    const transitionDur = req.transition !== 'none' && preparedScenes.length > 1 ? 0.45 : 0;
    const filterParts: string[] = [];
    let nextInputIdx = 0;

    for (let i = 0; i < preparedScenes.length; i++) {
      const sc = preparedScenes[i];
      const clipDur = i < preparedScenes.length - 1 ? durations[i] + transitionDur : durations[i];
      const totalFrames = Math.max(24, Math.ceil(clipDur * 24));

      if (sc.videoClipPath) {
        const clipIdx = nextInputIdx++;
        ffmpegArgs.push('-stream_loop', '-1', '-t', clipDur.toFixed(2), '-i', sc.videoClipPath);
        const ovIdx = nextInputIdx++;
        ffmpegArgs.push('-loop', '1', '-t', clipDur.toFixed(2), '-framerate', '24', '-i', sc.framePath);

        filterParts.push(
          `[${clipIdx}:v]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},fps=24,setsar=1,format=rgba[bg${i}]`
        );
        filterParts.push(`[${ovIdx}:v]scale=${width}:${height},format=rgba[ov${i}]`);
        filterParts.push(
          `[bg${i}][ov${i}]overlay=0:0:shortest=1,trim=duration=${clipDur.toFixed(2)},setpts=PTS-STARTPTS,format=yuv420p[v${i}]`
        );
      } else if (req.enableMotionEffects) {
        // Subtle Ken Burns camera motion effect on still scenes so every frame feels alive & broadcast-grade
        const imgIdx = nextInputIdx++;
        ffmpegArgs.push('-i', sc.framePath);
        const zoomExpr =
          i % 2 === 0
            ? `min(zoom+0.0007,1.08)`
            : `if(lte(zoom,1.0),1.08,max(1.0,zoom-0.0007))`;
        filterParts.push(
          `[${imgIdx}:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=#0A0B0E,zoompan=z='${zoomExpr}':d=${totalFrames}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${width}x${height}:fps=24,setsar=1,trim=duration=${clipDur.toFixed(2)},setpts=PTS-STARTPTS,format=yuv420p[v${i}]`
        );
      } else {
        const imgIdx = nextInputIdx++;
        ffmpegArgs.push('-loop', '1', '-t', clipDur.toFixed(2), '-framerate', '24', '-i', sc.framePath);
        filterParts.push(
          `[${imgIdx}:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=#0A0B0E,setsar=1,format=yuv420p[v${i}]`
        );
      }
    }

    let voiceInputIndex = -1;
    if (voicePath) {
      voiceInputIndex = nextInputIdx++;
      ffmpegArgs.push('-i', voicePath);
    }

    let bgmInputIndex = -1;
    const totalVideoDur = durations.reduce((acc, d) => acc + d, 0);
    const bgmExpr = !req.uploadedBgmPath ? getBgmExpression(req.bgmPreset) : null;

    if (req.uploadedBgmPath && fs.existsSync(req.uploadedBgmPath)) {
      bgmInputIndex = nextInputIdx++;
      ffmpegArgs.push('-stream_loop', '-1', '-t', totalVideoDur.toFixed(2), '-i', req.uploadedBgmPath);
    } else if (bgmExpr) {
      bgmInputIndex = nextInputIdx++;
      ffmpegArgs.push(
        '-f',
        'lavfi',
        '-t',
        totalVideoDur.toFixed(2),
        '-i',
        `aevalsrc=${bgmExpr}:s=44100:d=${totalVideoDur.toFixed(2)}`
      );
    }

    let videoLabel = 'v0';
    if (preparedScenes.length > 1) {
      if (req.transition === 'none') {
        const concatInputs = preparedScenes.map((_, i) => `[v${i}]`).join('');
        filterParts.push(`${concatInputs}concat=n=${preparedScenes.length}:v=1:a=0[vcat]`);
        videoLabel = 'vcat';
      } else {
        const allowedTransitions = new Set(['fade', 'wipeleft', 'slideleft', 'dissolve']);
        const transName = allowedTransitions.has(req.transition) ? req.transition : 'fade';
        let offset = durations[0];
        let prev = 'v0';
        for (let i = 1; i < preparedScenes.length; i++) {
          const out = i === preparedScenes.length - 1 ? 'vxf' : `vx${i}`;
          filterParts.push(
            `[${prev}][v${i}]xfade=transition=${transName}:duration=${transitionDur.toFixed(2)}:offset=${offset.toFixed(2)}[${out}]`
          );
          prev = out;
          offset += durations[i];
        }
        videoLabel = 'vxf';
      }
    }

    // Apply broadcast color grading + smooth intro fade-in and outro fade-out effects
    const postEffects: string[] = [];
    if (req.colorGrade === 'cinematic') {
      postEffects.push('eq=contrast=1.06:saturation=1.10:brightness=-0.01');
    } else if (req.colorGrade === 'vibrant') {
      postEffects.push('eq=contrast=1.05:saturation=1.16');
    } else if (req.colorGrade === 'studio') {
      postEffects.push('eq=contrast=1.03:saturation=1.06');
    }
    if (req.enableMotionEffects && totalVideoDur >= 2.5) {
      const fadeOutStart = Math.max(0.5, Number((totalVideoDur - 0.5).toFixed(2)));
      postEffects.push(`fade=t=in:st=0:d=0.35`, `fade=t=out:st=${fadeOutStart}:d=0.45`);
    }
    if (postEffects.length > 0) {
      filterParts.push(`[${videoLabel}]${postEffects.join(',')},format=yuv420p[vfx]`);
      videoLabel = 'vfx';
    }

    // Optional SRT subtitle burn-in via libass
    if (req.burnSubtitles && srtContent.trim().length > 0) {
      const escapedSrt = srtPublicPath.replace(/\\/g, '/').replace(/:/g, '\\:');
      const fontSize = req.format === '9:16' ? 14 : 18;
      filterParts.push(
        `[${videoLabel}]subtitles='${escapedSrt}':force_style='FontName=DejaVu Sans,FontSize=${fontSize},PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BackColour=&H80000000,BorderStyle=3,Outline=1,Shadow=0,MarginV=36'[vsub]`
      );
      videoLabel = 'vsub';
    }

    // Audio mixing graph with gentle normalization & smooth BGM outro fade
    const bgmVol = Math.max(0.05, Math.min(0.6, Number(req.bgmVolume ?? 0.16)));
    const bgmFadeOutStart = Math.max(0.5, Number((totalVideoDur - 1.0).toFixed(2)));
    let audioLabel: string | null = null;

    if (voiceInputIndex >= 0 && bgmInputIndex >= 0) {
      filterParts.push(
        `[${voiceInputIndex}:a]aformat=sample_rates=44100:channel_layouts=stereo,dynaudnorm=f=150:g=11,volume=1.0[avoice]`
      );
      filterParts.push(
        `[${bgmInputIndex}:a]aformat=sample_rates=44100:channel_layouts=stereo,lowpass=f=2400,volume=${bgmVol.toFixed(2)},afade=t=in:st=0:d=0.6,afade=t=out:st=${bgmFadeOutStart}:d=0.9[abgm]`
      );
      filterParts.push(`[avoice][abgm]amix=inputs=2:duration=longest:dropout_transition=2[aout]`);
      audioLabel = 'aout';
    } else if (voiceInputIndex >= 0) {
      filterParts.push(
        `[${voiceInputIndex}:a]aformat=sample_rates=44100:channel_layouts=stereo,dynaudnorm=f=150:g=11[aout]`
      );
      audioLabel = 'aout';
    } else if (bgmInputIndex >= 0) {
      filterParts.push(
        `[${bgmInputIndex}:a]aformat=sample_rates=44100:channel_layouts=stereo,lowpass=f=2800,volume=${(bgmVol * 1.4).toFixed(2)},afade=t=in:st=0:d=0.6,afade=t=out:st=${bgmFadeOutStart}:d=0.9[aout]`
      );
      audioLabel = 'aout';
    } else {
      // Silent stereo track so YouTube always accepts the MP4 audio container cleanly
      filterParts.push(`anullsrc=r=44100:cl=stereo,atrim=0:${totalVideoDur.toFixed(2)}[aout]`);
      audioLabel = 'aout';
    }

    const outFilename = `${jobId}.mp4`;
    const outPath = resolveSafeMediaPath(outFilename);

    ffmpegArgs.push(
      '-filter_complex',
      filterParts.join(';'),
      '-map',
      `[${videoLabel}]`,
      '-map',
      `[${audioLabel}]`,
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '23',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-t',
      totalVideoDur.toFixed(2),
      '-movflags',
      '+faststart',
      outPath
    );

    await execFileAsync('ffmpeg', ffmpegArgs, { timeout: 120000, maxBuffer: 10 * 1024 * 1024 });

    const stat = fs.statSync(outPath);
    const actualDuration = (await probeAudioDuration(outPath)) || totalVideoDur;

    return {
      videoId: jobId,
      videoUrl: `/api/media/${outFilename}`,
      srtUrl: `/api/media/${srtFilename}`,
      sizeBytes: stat.size,
      durationSec: Number(actualDuration.toFixed(1)),
      width,
      height,
      format: req.format,
    };
  } finally {
    // Remove intermediate scene frames directory
    fs.rmSync(jobDir, { recursive: true, force: true });
  }
}

export interface AssembleAiClipInput {
  clipPath: string;
  durationSec: number;
  subtitle: string;
}

export interface AssembleAiVideoRequest {
  clips: AssembleAiClipInput[];
  format: '16:9' | '9:16';
  transition: 'fade' | 'wipeleft' | 'slideleft' | 'dissolve' | 'none';
  burnSubtitles: boolean;
  audioId?: string;
  uploadedVoicePath?: string;
  bgmPreset: 'none' | 'ambient_pad' | 'lo_fi_pulse' | 'cinematic_drone';
  uploadedBgmPath?: string;
  bgmVolume?: number;
  colorGrade?: 'studio' | 'cinematic' | 'vibrant' | 'none';
  preserveClipAudio?: boolean;
}

/**
 * Pure moving-video FFmpeg editor for Real AI Video Generation Engine.
 * Strictly requires real MP4 clips for every scene — NEVER falls back to static images or Ken Burns zoompan.
 */
export async function assembleAiVideoClipsWithFFmpeg(req: AssembleAiVideoRequest): Promise<{
  videoId: string;
  videoUrl: string;
  srtUrl: string;
  sizeBytes: number;
  durationSec: number;
  width: number;
  height: number;
  format: '16:9' | '9:16';
}> {
  ensureMediaDir();

  if (!Array.isArray(req.clips) || req.clips.length === 0 || req.clips.length > 24) {
    throw new Error('Provide between 1 and 24 generated AI video clips to assemble.');
  }

  const width = req.format === '9:16' ? 720 : 1280;
  const height = req.format === '9:16' ? 1280 : 720;
  const jobId = `aivid_${crypto.randomBytes(8).toString('hex')}`;

  const validatedClips: Array<{ clipPath: string; durationSec: number; subtitle: string; hasAudio: boolean }> = [];
  for (let i = 0; i < req.clips.length; i++) {
    const clip = req.clips[i];
    const resolvedClip = path.resolve(clip.clipPath);
    if (!resolvedClip.startsWith(MEDIA_DIR + path.sep) || !fs.existsSync(resolvedClip)) {
      throw new Error(`Missing generated AI video clip for scene ${i + 1}. Refusing to substitute stock images.`);
    }
    const probe = await probeMediaStreams(resolvedClip);
    if (!probe.valid || !probe.hasVideo || probe.durationSec < 1) {
      throw new Error(`Scene ${i + 1} video clip failed stream validation (duration=${probe.durationSec}s).`);
    }
    const targetDur = Math.max(2, Math.min(30, Number(clip.durationSec) || probe.durationSec));
    validatedClips.push({
      clipPath: resolvedClip,
      durationSec: Math.min(targetDur, Math.max(2, probe.durationSec)),
      subtitle: clip.subtitle || '',
      hasAudio: probe.hasAudio,
    });
  }

  // Resolve optional voiceover audio (Hindi, Marathi, or English)
  let voicePath: string | null = null;
  if (req.uploadedVoicePath && fs.existsSync(req.uploadedVoicePath)) {
    voicePath = req.uploadedVoicePath;
  } else if (req.audioId) {
    const candidate = resolveSafeMediaPath(`${req.audioId}.wav`);
    if (fs.existsSync(candidate)) {
      voicePath = candidate;
    }
  }

  const durations = validatedClips.map((c) => c.durationSec);
  const totalClipDur = durations.reduce((acc, d) => acc + d, 0);

  // Write synchronized SRT subtitles
  const srtFilename = `${jobId}.srt`;
  const srtPublicPath = resolveSafeMediaPath(srtFilename);
  const srtContent = buildSrtContent(
    validatedClips.map((c, idx) => ({
      frameBase64: '',
      durationSec: durations[idx],
      subtitle: c.subtitle,
    }))
  );
  fs.writeFileSync(srtPublicPath, srtContent, 'utf-8');

  const ffmpegArgs: string[] = ['-y'];
  const transitionDur = req.transition !== 'none' && validatedClips.length > 1 ? 0.45 : 0;
  const filterParts: string[] = [];
  let nextInputIdx = 0;

  for (let i = 0; i < validatedClips.length; i++) {
    const sc = validatedClips[i];
    const clipDur = i < validatedClips.length - 1 ? durations[i] + transitionDur : durations[i];
    const clipIdx = nextInputIdx++;
    // Loop only if voiceover/transition padding slightly exceeds clip length
    ffmpegArgs.push('-stream_loop', '-1', '-t', clipDur.toFixed(2), '-i', sc.clipPath);
    filterParts.push(
      `[${clipIdx}:v]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},fps=24,setsar=1,trim=duration=${clipDur.toFixed(2)},setpts=PTS-STARTPTS,format=yuv420p[v${i}]`
    );
  }

  let voiceInputIndex = -1;
  if (voicePath) {
    voiceInputIndex = nextInputIdx++;
    ffmpegArgs.push('-i', voicePath);
  }

  let bgmInputIndex = -1;
  const bgmExpr = !req.uploadedBgmPath ? getBgmExpression(req.bgmPreset) : null;
  if (req.uploadedBgmPath && fs.existsSync(req.uploadedBgmPath)) {
    bgmInputIndex = nextInputIdx++;
    ffmpegArgs.push('-stream_loop', '-1', '-t', totalClipDur.toFixed(2), '-i', req.uploadedBgmPath);
  } else if (bgmExpr) {
    bgmInputIndex = nextInputIdx++;
    ffmpegArgs.push(
      '-f',
      'lavfi',
      '-t',
      totalClipDur.toFixed(2),
      '-i',
      `aevalsrc=${bgmExpr}:s=44100:d=${totalClipDur.toFixed(2)}`
    );
  }

  let videoLabel = 'v0';
  if (validatedClips.length > 1) {
    if (req.transition === 'none') {
      const concatInputs = validatedClips.map((_, i) => `[v${i}]`).join('');
      filterParts.push(`${concatInputs}concat=n=${validatedClips.length}:v=1:a=0[vcat]`);
      videoLabel = 'vcat';
    } else {
      const allowedTransitions = new Set(['fade', 'wipeleft', 'slideleft', 'dissolve']);
      const transName = allowedTransitions.has(req.transition) ? req.transition : 'fade';
      let offset = durations[0];
      let prev = 'v0';
      for (let i = 1; i < validatedClips.length; i++) {
        const out = i === validatedClips.length - 1 ? 'vxf' : `vx${i}`;
        filterParts.push(
          `[${prev}][v${i}]xfade=transition=${transName}:duration=${transitionDur.toFixed(2)}:offset=${offset.toFixed(2)}[${out}]`
        );
        prev = out;
        offset += durations[i];
      }
      videoLabel = 'vxf';
    }
  }

  const postEffects: string[] = [];
  if (req.colorGrade === 'cinematic') {
    postEffects.push('eq=contrast=1.06:saturation=1.10:brightness=-0.01');
  } else if (req.colorGrade === 'vibrant') {
    postEffects.push('eq=contrast=1.05:saturation=1.16');
  } else if (req.colorGrade === 'studio') {
    postEffects.push('eq=contrast=1.03:saturation=1.06');
  }
  if (postEffects.length > 0) {
    filterParts.push(`[${videoLabel}]${postEffects.join(',')},format=yuv420p[vfx]`);
    videoLabel = 'vfx';
  }

  if (req.burnSubtitles && srtContent.trim().length > 0) {
    const escapedSrt = srtPublicPath.replace(/\\/g, '/').replace(/:/g, '\\:');
    const fontSize = req.format === '9:16' ? 14 : 18;
    filterParts.push(
      `[${videoLabel}]subtitles='${escapedSrt}':force_style='FontName=DejaVu Sans,FontSize=${fontSize},PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BackColour=&H80000000,BorderStyle=3,Outline=1,Shadow=0,MarginV=36'[vsub]`
    );
    videoLabel = 'vsub';
  }

  const bgmVol = Math.max(0.05, Math.min(0.6, Number(req.bgmVolume ?? 0.16)));
  const bgmFadeOutStart = Math.max(0.5, Number((totalClipDur - 1.0).toFixed(2)));
  let audioLabel = 'aout';

  if (voiceInputIndex >= 0 && bgmInputIndex >= 0) {
    filterParts.push(
      `[${voiceInputIndex}:a]aformat=sample_rates=44100:channel_layouts=stereo,dynaudnorm=f=150:g=11,volume=1.0[avoice]`
    );
    filterParts.push(
      `[${bgmInputIndex}:a]aformat=sample_rates=44100:channel_layouts=stereo,lowpass=f=2400,volume=${bgmVol.toFixed(2)},afade=t=in:st=0:d=0.6,afade=t=out:st=${bgmFadeOutStart}:d=0.9[abgm]`
    );
    filterParts.push(`[avoice][abgm]amix=inputs=2:duration=longest:dropout_transition=2[aout]`);
  } else if (voiceInputIndex >= 0) {
    filterParts.push(
      `[${voiceInputIndex}:a]aformat=sample_rates=44100:channel_layouts=stereo,dynaudnorm=f=150:g=11[aout]`
    );
  } else if (bgmInputIndex >= 0) {
    filterParts.push(
      `[${bgmInputIndex}:a]aformat=sample_rates=44100:channel_layouts=stereo,lowpass=f=2800,volume=${(bgmVol * 1.4).toFixed(2)},afade=t=in:st=0:d=0.6,afade=t=out:st=${bgmFadeOutStart}:d=0.9[aout]`
    );
  } else {
    filterParts.push(`anullsrc=r=44100:cl=stereo,atrim=0:${totalClipDur.toFixed(2)}[aout]`);
  }

  const outFilename = `${jobId}.mp4`;
  const outPath = resolveSafeMediaPath(outFilename);

  ffmpegArgs.push(
    '-filter_complex',
    filterParts.join(';'),
    '-map',
    `[${videoLabel}]`,
    '-map',
    `[${audioLabel}]`,
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '22',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-t',
    totalClipDur.toFixed(2),
    '-movflags',
    '+faststart',
    outPath
  );

  await execFileAsync('ffmpeg', ffmpegArgs, { timeout: 180_000, maxBuffer: 10 * 1024 * 1024 });

  const stat = fs.statSync(outPath);
  const actualDuration = (await probeAudioDuration(outPath)) || totalClipDur;

  return {
    videoId: jobId,
    videoUrl: `/api/media/${outFilename}`,
    srtUrl: `/api/media/${srtFilename}`,
    sizeBytes: stat.size,
    durationSec: Number(actualDuration.toFixed(1)),
    width,
    height,
    format: req.format,
  };
}

export async function extractVideoThumbnailFrame(
  videoPath: string,
  outputId?: string
): Promise<{ thumbnailId: string; thumbnailUrl: string; thumbnailPath: string }> {
  ensureMediaDir();
  const resolvedVideo = path.resolve(videoPath);
  if (!resolvedVideo.startsWith(MEDIA_DIR + path.sep) || !fs.existsSync(resolvedVideo)) {
    throw new Error('Video file not found for thumbnail extraction.');
  }
  const thumbId = outputId || `aithumb_${crypto.randomBytes(6).toString('hex')}`;
  const thumbFilename = `${thumbId}.png`;
  const thumbPath = resolveSafeMediaPath(thumbFilename);

  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-ss',
      '0.5',
      '-i',
      resolvedVideo,
      '-vframes',
      '1',
      '-vf',
      'scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720',
      thumbPath,
    ],
    { timeout: 20_000 }
  );

  return {
    thumbnailId: thumbId,
    thumbnailUrl: `/api/media/${thumbFilename}`,
    thumbnailPath: thumbPath,
  };
}

