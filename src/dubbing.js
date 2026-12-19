import { execFile } from 'node:child_process';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import ffmpegPath from 'ffmpeg-static';
import { probeDuration } from './media.js';

const execFileAsync = promisify(execFile);
const EXEC_OPTS = { maxBuffer: 10 * 1024 * 1024 };

export const JP_DUB_VOICES = [
  { id: 'ja-JP-NanamiNeural', label: 'Nanami (Nữ · Tự nhiên)' },
  { id: 'ja-JP-KeitaNeural', label: 'Keita (Nam · Tự nhiên)' },
];

/**
 * Maps Edge TTS WordBoundary events onto segment tokens so karaoke highlights
 * follow the actual Japanese dubbing voice timing.
 */
function alignTokensWithWordBoundaries(tokens, boundaries, segStart, actualDur) {
  if (!Array.isArray(tokens) || tokens.length === 0) return tokens;
  if (!Array.isArray(boundaries) || boundaries.length === 0) {
    // Even proportional distribution inside actualDur
    const weights = tokens.map((t) => Math.max(1, (t.surface || '').length));
    const totalW = weights.reduce((a, b) => a + b, 0);
    let cursor = segStart;
    return tokens.map((tok, i) => {
      const slice = (weights[i] / totalW) * actualDur;
      const start = Number(cursor.toFixed(3));
      cursor += slice;
      const end = Number((i === tokens.length - 1 ? segStart + actualDur : cursor).toFixed(3));
      return { ...tok, start, end };
    });
  }

  // Build cumulative character map across boundaries
  const totalChars = tokens.reduce((acc, t) => acc + Math.max(1, (t.surface || '').length), 0);
  const bFirstStart = boundaries[0].start;
  const bLastEnd = Math.max(bFirstStart + 0.1, boundaries[boundaries.length - 1].end);
  const bSpan = bLastEnd - bFirstStart;

  // Map each character index in boundary stream to a time, then map tokens proportionally
  const charTimes = [];
  for (const b of boundaries) {
    const len = Math.max(1, (b.text || '').length);
    const step = (b.end - b.start) / len;
    for (let c = 0; c < len; c++) {
      charTimes.push({
        start: b.start + c * step,
        end: b.start + (c + 1) * step,
      });
    }
  }

  if (charTimes.length === 0) return tokens;

  let charCursor = 0;
  return tokens.map((tok, idx) => {
    const surfLen = Math.max(1, (tok.surface || '').length);
    const ratioStart = charCursor / totalChars;
    charCursor += surfLen;
    const ratioEnd = charCursor / totalChars;

    const i0 = Math.min(charTimes.length - 1, Math.floor(ratioStart * charTimes.length));
    const i1 = Math.min(charTimes.length - 1, Math.max(i0, Math.ceil(ratioEnd * charTimes.length) - 1));

    const relStart = ((charTimes[i0].start - bFirstStart) / bSpan) * actualDur;
    const relEnd = ((charTimes[i1].end - bFirstStart) / bSpan) * actualDur;

    return {
      ...tok,
      start: Number((segStart + relStart).toFixed(3)),
      end: Number(
        (idx === tokens.length - 1 ? segStart + actualDur : Math.max(segStart + relStart + 0.05, segStart + relEnd)).toFixed(3)
      ),
    };
  });
}

function toEdgeRateString(rate = 1.0) {
  const pct = Math.round((Number(rate) - 1.0) * 100);
  if (pct === 0) return 'default';
  return `${pct > 0 ? '+' : ''}${pct}%`;
}

/**
 * Synthesizes a single Japanese segment using Microsoft Edge Neural TTS
 * and returns the raw MP3 path + word boundary timings.
 */
async function synthesizeSegmentTTS(tts, text, outPath, rate = 1.0) {
  const { audioStream, metadataStream } = tts.toStream(text, {
    rate: toEdgeRateString(rate),
  });

  const audioChunks = [];
  const boundaries = [];

  await new Promise((resolve, reject) => {
    audioStream.on('data', (chunk) => audioChunks.push(chunk));
    metadataStream?.on('data', (raw) => {
      try {
        const parsed = JSON.parse(raw.toString());
        for (const item of parsed.Metadata || []) {
          if (item.Type === 'WordBoundary' && item.Data) {
            const start = Number(item.Data.Offset || 0) / 10_000_000;
            const dur = Number(item.Data.Duration || 0) / 10_000_000;
            boundaries.push({
              text: item.Data.text?.Text || '',
              start,
              end: start + dur,
            });
          }
        }
      } catch {
        // Ignore partial metadata chunks
      }
    });
    audioStream.on('end', resolve);
    audioStream.on('error', reject);
  });

  await fsp.writeFile(outPath, Buffer.concat(audioChunks));
  const duration = await probeDuration(outPath);
  return { duration, boundaries };
}

/**
 * Generates a full-length synchronized Japanese dubbing audio track (`dubbed_ja.mp3`)
 * for all segments in a Vietnamese-to-Japanese project, and updates token timings
 * so Karaoke highlights stay locked to the dubbed Japanese voice.
 */
export async function generateJapaneseDubbing({
  segments,
  workDir,
  totalDuration,
  voice = 'ja-JP-NanamiNeural',
  dubRate = 1.0,
  onProgress = () => {},
}) {
  if (!Array.isArray(segments) || segments.length === 0) {
    throw new Error('Chưa có câu phụ đề tiếng Nhật để lồng tiếng.');
  }

  const validVoice = JP_DUB_VOICES.some((v) => v.id === voice) ? voice : 'ja-JP-NanamiNeural';
  const tempDir = path.join(workDir, '_dub_tmp');
  await fsp.mkdir(tempDir, { recursive: true });

  const tts = new MsEdgeTTS({ synthesisTimeoutMs: 30_000 });
  const updatedSegments = segments.map((s) => ({ ...s, tokens: [...(s.tokens || [])] }));
  const placedClips = [];

  try {
    await tts.setMetadata(validVoice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3, {
      wordBoundaryEnabled: true,
    });

    for (let i = 0; i < updatedSegments.length; i++) {
      const seg = updatedSegments[i];
      const jpText = String(seg.jp || '').trim();
      if (!jpText) continue;

      onProgress(
        Math.round(((i + 1) / updatedSegments.length) * 80),
        `Đang tạo giọng lồng tiếng Nhật câu ${i + 1}/${updatedSegments.length}...`
      );

      const rawPath = path.join(tempDir, `seg_${i}_raw.mp3`);
      const fitPath = path.join(tempDir, `seg_${i}_fit.wav`);

      const { duration: ttsDur, boundaries } = await synthesizeSegmentTTS(tts, jpText, rawPath, dubRate);
      if (ttsDur <= 0.02) continue;

      const nextStart = i + 1 < updatedSegments.length ? updatedSegments[i + 1].start : totalDuration;
      const maxWindow = Math.max(0.4, (nextStart > seg.start ? nextStart : totalDuration) - seg.start - 0.06);
      const preferredWindow = Math.max(0.4, seg.end - seg.start);

      // Fit into available gap before the next segment; gently speed up only if it would collide
      let tempo = 1.0;
      let finalDur = ttsDur;
      if (ttsDur > maxWindow) {
        tempo = Math.min(1.48, Math.max(1.0, ttsDur / maxWindow));
        finalDur = ttsDur / tempo;
      }

      // Convert/stretch segment to uniform 44.1kHz stereo WAV for exact timeline mixing
      const afFilters = [];
      if (tempo > 1.01) {
        afFilters.push(`atempo=${tempo.toFixed(4)}`);
      }
      afFilters.push('aresample=44100');

      await execFileAsync(ffmpegPath, [
        '-y',
        '-i', rawPath,
        '-af', afFilters.join(','),
        '-ac', '2',
        '-ar', '44100',
        fitPath,
      ], EXEC_OPTS);

      const probedFitDur = await probeDuration(fitPath);
      const actualDur = probedFitDur > 0 ? probedFitDur : finalDur;

      // Update segment end within safe non-overlapping range and sync token timings
      const syncedEnd = Math.max(
        seg.start + actualDur,
        Math.min(maxWindow + seg.start, Math.max(preferredWindow + seg.start, seg.start + actualDur))
      );
      seg.end = Number(Math.min(totalDuration || syncedEnd, syncedEnd).toFixed(3));
      seg.tokens = alignTokensWithWordBoundaries(seg.tokens, boundaries, seg.start, actualDur);

      placedClips.push({
        file: fitPath,
        delayMs: Math.max(0, Math.round(seg.start * 1000)),
      });
    }
  } finally {
    tts.close();
  }

  const dubOutPath = path.join(workDir, 'dubbed_ja.mp3');

  try {
    if (placedClips.length === 0) {
      throw new Error('Không tạo được đoạn âm thanh lồng tiếng nào.');
    }

    onProgress(88, 'Đang ghép timeline âm thanh lồng tiếng tiếng Nhật...');

    const maxClipDur = Math.max(totalDuration || 10, updatedSegments[updatedSegments.length - 1]?.end || 10);
    const ffmpegArgs = [
      '-y',
      '-f', 'lavfi',
      '-t', maxClipDur.toFixed(3),
      '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100',
    ];

    const filterParts = [];
    const mixInputs = ['[0:a]'];

    placedClips.forEach((clip, idx) => {
      const inputIdx = idx + 1;
      ffmpegArgs.push('-i', clip.file);
      filterParts.push(`[${inputIdx}:a]adelay=${clip.delayMs}|${clip.delayMs}[d${inputIdx}]`);
      mixInputs.push(`[d${inputIdx}]`);
    });

    // normalize=0 prevents amix from dividing volume by N inputs!
    const filterComplex =
      `${filterParts.join(';')};` +
      `${mixInputs.join('')}amix=inputs=${mixInputs.length}:duration=first:normalize=0,alimiter=limit=0.95[aout]`;

    ffmpegArgs.push(
      '-filter_complex', filterComplex,
      '-map', '[aout]',
      '-c:a', 'libmp3lame',
      '-b:a', '192k',
      dubOutPath
    );

    await execFileAsync(ffmpegPath, ffmpegArgs, EXEC_OPTS);
  } finally {
    // Always clean temp segment clips even if mixing fails
    await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }

  onProgress(100, 'Hoàn tất lồng tiếng tiếng Nhật!');
  return {
    dubFilename: 'dubbed_ja.mp3',
    dubPath: dubOutPath,
    segments: updatedSegments,
    voice: validVoice,
  };
}
