import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas, GlobalFonts, loadImage } from '@napi-rs/canvas';
import ffmpegPath from 'ffmpeg-static';
import {
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  DEFAULT_CONFIG,
  FIXED_BRAND,
  drawOverlayFrame,
  drawStaticExportBackdrop,
  findSegmentAtTime,
  getVideoRect,
} from '../public/shared/renderer.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_LOGO_PATH = path.join(__dirname, '..', 'public', 'assets', 'ippo-logo.jpg');

let fontsRegistered = false;

export function ensureFontsRegistered() {
  if (fontsRegistered) return;
  const candidates = [
    ['C:/Windows/Fonts/YuGothB.ttc', 'Yu Gothic'],
    ['C:/Windows/Fonts/YuGothM.ttc', 'Yu Gothic'],
    ['C:/Windows/Fonts/YuGothR.ttc', 'Yu Gothic'],
    ['C:/Windows/Fonts/NotoSansJP-VF.ttf', 'Noto Sans JP'],
    ['C:/Windows/Fonts/meiryob.ttc', 'Meiryo'],
    ['C:/Windows/Fonts/segoeuib.ttf', 'Segoe UI'],
    ['C:/Windows/Fonts/segoeui.ttf', 'Segoe UI'],
    ['C:/Windows/Fonts/arialbd.ttf', 'Arial'],
    ['C:/Windows/Fonts/arial.ttf', 'Arial'],
  ];

  for (const [fontPath, family] of candidates) {
    if (fs.existsSync(fontPath)) {
      try {
        GlobalFonts.registerFromPath(fontPath, family);
      } catch (err) {
        console.warn(`Font register skip (${fontPath}):`, err.message);
      }
    }
  }
  fontsRegistered = true;
}

/**
 * Builds the FFmpeg filtergraph that scales/crops/blurs the source video into [base]
 * and overlays the 1080x1920 RGBA Canvas stream (input 1) onto it.
 */
function buildFilterComplex(layout, videoFit, playbackRate = 1.0) {
  const rect = getVideoRect(layout);
  const speedPts = playbackRate !== 1.0 ? `setpts=${(1 / playbackRate).toFixed(4)}*PTS,` : '';

  if (layout === 'fullscreen') {
    if (videoFit === 'contain') {
      return (
        `color=c=0x120e0b:s=${CANVAS_WIDTH}x${CANVAS_HEIGHT}:r=30[bg];` +
        `[0:v]${speedPts}split=2[vblur][vfg];` +
        `[vblur]scale=${CANVAS_WIDTH}:${CANVAS_HEIGHT}:force_original_aspect_ratio=increase,crop=${CANVAS_WIDTH}:${CANVAS_HEIGHT},boxblur=24:2,eq=brightness=-0.12[blurbg];` +
        `[vfg]scale=${CANVAS_WIDTH}:${CANVAS_HEIGHT}:force_original_aspect_ratio=decrease[fg];` +
        `[bg][blurbg]overlay=0:0:shortest=1[b1];` +
        `[b1][fg]overlay=(W-w)/2:(H-h)/2:shortest=1[base];` +
        `[base][1:v]overlay=0:0:shortest=1,format=yuv420p[out]`
      );
    }
    return (
      `[0:v]${speedPts}scale=${CANVAS_WIDTH}:${CANVAS_HEIGHT}:force_original_aspect_ratio=increase,crop=${CANVAS_WIDTH}:${CANVAS_HEIGHT}[base];` +
      `[base][1:v]overlay=0:0:shortest=1,format=yuv420p[out]`
    );
  }

  // 'framed' or 'split': put video inside rect (rect.x, rect.y, rect.w, rect.h)
  if (videoFit === 'cover') {
    return (
      `color=c=0x120e0b:s=${CANVAS_WIDTH}x${CANVAS_HEIGHT}:r=30[bg];` +
      `[0:v]${speedPts}scale=${rect.w}:${rect.h}:force_original_aspect_ratio=increase,crop=${rect.w}:${rect.h}[vfit];` +
      `[bg][vfit]overlay=${rect.x}:${rect.y}:shortest=1[base];` +
      `[base][1:v]overlay=0:0:shortest=1,format=yuv420p[out]`
    );
  }

  // 'contain' with blurred fill inside the video frame box
  return (
    `color=c=0x120e0b:s=${CANVAS_WIDTH}x${CANVAS_HEIGHT}:r=30[bg];` +
    `[0:v]${speedPts}split=2[vblur][vfg];` +
    `[vblur]scale=${rect.w}:${rect.h}:force_original_aspect_ratio=increase,crop=${rect.w}:${rect.h},boxblur=22:2,eq=brightness=-0.15[blurbox];` +
    `[vfg]scale=${rect.w}:${rect.h}:force_original_aspect_ratio=decrease[fgbox];` +
    `[bg][blurbox]overlay=${rect.x}:${rect.y}:shortest=1[b1];` +
    `[b1][fgbox]overlay=${rect.x}+(${rect.w}-w)/2:${rect.y}+(${rect.h}-h)/2:shortest=1[base];` +
    `[base][1:v]overlay=0:0:shortest=1,format=yuv420p[out]`
  );
}

/**
 * Exports a TikTok-ready 1080x1920 30fps H.264/AAC MP4 video using @napi-rs/canvas + FFmpeg.
 */
export async function exportTikTokVideo({
  project,
  videoPath,
  outputPath,
  duration,
  hasAudio = true,
  logoPath = null,
  dubAudioPath = null,
  onProgress = () => {},
}) {
  ensureFontsRegistered();

  const fps = 30;
  const cfg = { ...DEFAULT_CONFIG, ...(project?.config || {}) };
  const playbackRate = Math.max(0.5, Math.min(1.5, Number(cfg.playbackRate || 1.0)));
  const effectiveDuration = Math.max(0.5, duration / playbackRate);
  const totalFrames = Math.ceil(effectiveDuration * fps);

  let logoImage = null;
  const resolvedLogoPath =
    logoPath && fs.existsSync(logoPath)
      ? logoPath
      : fs.existsSync(DEFAULT_LOGO_PATH)
      ? DEFAULT_LOGO_PATH
      : null;

  if (resolvedLogoPath) {
    try {
      logoImage = await loadImage(resolvedLogoPath);
    } catch (err) {
      console.warn('Logo image load failed:', err.message);
    }
  }

  const canvas = createCanvas(CANVAS_WIDTH, CANVAS_HEIGHT);
  const ctx = canvas.getContext('2d');

  // Ensure Node font families resolve cleanly to registered Windows fonts and fixed IPPO branding
  const nodeProject = {
    ...project,
    config: {
      ...cfg,
      brandName: FIXED_BRAND.brandName,
      brandSub: FIXED_BRAND.brandSub,
      fontFamilyJP: '"Yu Gothic", "Noto Sans JP", "Meiryo", sans-serif',
      fontFamilyUI: '"Segoe UI", "Arial", sans-serif',
    },
  };

  const isDubMode = cfg.direction === 'vi-to-ja' || cfg.direction === 'en-to-ja';
  const useDub = Boolean(isDubMode && cfg.dubEnabled !== false && dubAudioPath && fs.existsSync(dubAudioPath));
  const origVol = Math.max(0, Math.min(1, Number(cfg.originalAudioVolume ?? 0.12)));

  let filterComplex = buildFilterComplex(cfg.layout, cfg.videoFit, playbackRate);

  const ffmpegArgs = [
    '-y',
    '-i', videoPath,
    '-f', 'rawvideo',
    '-pix_fmt', 'rgba',
    '-s', `${CANVAS_WIDTH}x${CANVAS_HEIGHT}`,
    '-r', String(fps),
    '-i', 'pipe:0',
  ];

  if (useDub) {
    ffmpegArgs.push('-i', dubAudioPath);
  } else if (!hasAudio) {
    ffmpegArgs.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100');
  }

  const tempoFilter = playbackRate !== 1.0 ? `,atempo=${playbackRate.toFixed(3)}` : '';

  if (useDub && hasAudio && origVol > 0.01) {
    filterComplex +=
      `;[0:a]volume=${origVol.toFixed(2)}[origa];` +
      `[2:a]volume=1.0[duba];` +
      `[origa][duba]amix=inputs=2:duration=longest:normalize=0${tempoFilter}[aout]`;
    ffmpegArgs.push('-filter_complex', filterComplex, '-map', '[out]', '-map', '[aout]', '-c:a', 'aac', '-b:a', '192k');
  } else if (useDub) {
    ffmpegArgs.push('-filter_complex', filterComplex, '-map', '[out]', '-map', '2:a');
    if (playbackRate !== 1.0) {
      ffmpegArgs.push('-filter:a', `atempo=${playbackRate.toFixed(3)}`);
    }
    ffmpegArgs.push('-c:a', 'aac', '-b:a', '192k');
  } else {
    ffmpegArgs.push('-filter_complex', filterComplex, '-map', '[out]');
    if (hasAudio) {
      ffmpegArgs.push('-map', '0:a?');
      if (playbackRate !== 1.0) {
        ffmpegArgs.push('-filter:a', `atempo=${playbackRate.toFixed(3)}`);
      }
      ffmpegArgs.push('-c:a', 'aac', '-b:a', '192k');
    } else {
      ffmpegArgs.push('-map', '2:a', '-c:a', 'aac', '-b:a', '128k', '-shortest');
    }
  }

  ffmpegArgs.push(
    '-c:v', 'libx264',
    '-preset', 'fast',
    '-crf', '19',
    '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
    '-r', String(fps),
    outputPath
  );

  // Pre-render static backdrop (background gradient + video hole cutout + border + logo + brand text) once
  const staticCanvas = createCanvas(CANVAS_WIDTH, CANVAS_HEIGHT);
  const staticCtx = staticCanvas.getContext('2d');
  drawStaticExportBackdrop(staticCtx, nodeProject.config, logoImage);

  // Cache identical consecutive frames (gaps, static cards, unchanged token+bar)
  const segments = nodeProject.segments || [];
  const computeFrameKey = (t) => {
    const { activeIndex, activeSegment, nextSegment } = findSegmentAtTime(segments, t);
    if (!activeSegment) {
      return `none:${nextSegment ? nextSegment.id || nextSegment.jp : ''}`;
    }
    const tokens = activeSegment.tokens || [];
    let tokIdx = -1;
    let tokBucket = 0;
    for (let i = 0; i < tokens.length; i++) {
      const tk = tokens[i];
      if (t >= (tk.start ?? activeSegment.start) && t <= (tk.end ?? activeSegment.end)) {
        tokIdx = i;
        if (cfg.highlightStyle === 'karaoke-fill' || cfg.highlightStyle === 'shadow-reading') {
          const td = Math.max(0.05, (tk.end ?? activeSegment.end) - (tk.start ?? activeSegment.start));
          tokBucket = Math.round(((t - (tk.start ?? activeSegment.start)) / td) * 20);
        }
        break;
      }
    }
    const segDur = Math.max(0.1, activeSegment.end - activeSegment.start);
    const barBucket = cfg.showProgressBar
      ? Math.round(((t - activeSegment.start) / segDur) * 180)
      : 0;
    return `seg:${activeIndex}:${tokIdx}:${tokBucket}:${barBucket}`;
  };

  await new Promise((resolve, reject) => {
    const ff = spawn(ffmpegPath, ffmpegArgs, { stdio: ['pipe', 'ignore', 'pipe'] });
    let stderrTail = '';

    ff.stderr.on('data', (chunk) => {
      stderrTail += chunk.toString();
      if (stderrTail.length > 4000) stderrTail = stderrTail.slice(-4000);
    });

    ff.on('error', reject);
    ff.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`FFmpeg thoát với mã ${code}: ${stderrTail.slice(-600)}`));
    });

    (async () => {
      try {
        let prevKey = null;
        let cachedBuffer = null;

        for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
          const outTime = frameIdx / fps;
          const sourceTime = Math.min(duration, outTime * playbackRate);
          const key = computeFrameKey(sourceTime);

          if (key !== prevKey || !cachedBuffer) {
            ctx.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
            ctx.drawImage(staticCanvas, 0, 0);
            drawOverlayFrame(ctx, nodeProject, sourceTime, {
              logoImage,
              skipStaticBackdrop: true,
            });
            cachedBuffer = Buffer.from(canvas.data());
            prevKey = key;
          }

          const ok = ff.stdin.write(cachedBuffer);
          if (!ok) {
            await new Promise((r) => ff.stdin.once('drain', r));
          }

          if (frameIdx % 15 === 0 || frameIdx === totalFrames - 1) {
            const pct = Math.min(99, Math.round(((frameIdx + 1) / totalFrames) * 100));
            onProgress(pct, frameIdx + 1, totalFrames);
          }
        }
        ff.stdin.end();
      } catch (err) {
        ff.kill('SIGKILL');
        reject(err);
      }
    })();
  });

  onProgress(100, totalFrames, totalFrames);
  return outputPath;
}
