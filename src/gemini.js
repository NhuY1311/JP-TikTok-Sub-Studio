import fs from 'node:fs/promises';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import * as z from 'zod';

const TokenSchema = z.object({
  surface: z.string(),
  furigana: z.string().default(''),
  romaji: z.string().default(''),
  start: z.number(),
  end: z.number(),
});

const SegmentSchema = z.object({
  id: z.string().optional(),
  start: z.number(),
  end: z.number(),
  jp: z.string(),
  furigana: z.string().default(''),
  romaji: z.string().default(''),
  vi: z.string(),
  tokens: z.array(TokenSchema).default([]),
});

const AnalysisResultSchema = z.object({
  title_vi: z.string().default('Học tiếng Nhật qua Video'),
  segments: z.array(SegmentSchema),
});

const RESPONSE_JSON_SCHEMA = {
  type: 'object',
  properties: {
    title_vi: {
      type: 'string',
      description: 'Short Vietnamese title summarizing the video topic (3-6 words).',
    },
    segments: {
      type: 'array',
      description: 'Ordered subtitle segments synchronized with speech in the video.',
      items: {
        type: 'object',
        properties: {
          start: { type: 'number', description: 'Segment start time in seconds.' },
          end: { type: 'number', description: 'Segment end time in seconds.' },
          jp: { type: 'string', description: 'Natural Japanese sentence/phrase (Kanji + Kana).' },
          furigana: { type: 'string', description: 'Full hiragana reading of the segment.' },
          romaji: { type: 'string', description: 'Natural Hepburn romaji reading with spaces between words.' },
          vi: { type: 'string', description: 'Natural, concise Vietnamese translation.' },
          tokens: {
            type: 'array',
            description: 'Word/morpheme tokens making up jp, with per-word timing for karaoke highlighting.',
            items: {
              type: 'object',
              properties: {
                surface: { type: 'string', description: 'Exact surface form in Japanese (must concatenate to jp).' },
                furigana: { type: 'string', description: 'Hiragana reading of this token (empty string if pure kana/punctuation).' },
                romaji: { type: 'string', description: 'Hepburn romaji of this token.' },
                start: { type: 'number', description: 'Token start time in seconds.' },
                end: { type: 'number', description: 'Token end time in seconds.' },
              },
              required: ['surface', 'furigana', 'romaji', 'start', 'end'],
            },
          },
        },
        required: ['start', 'end', 'jp', 'furigana', 'romaji', 'vi', 'tokens'],
      },
    },
  },
  required: ['title_vi', 'segments'],
};

function parseOffsetSeconds(offsetStr) {
  if (typeof offsetStr === 'number') return offsetStr;
  if (!offsetStr || typeof offsetStr !== 'string') return null;
  const match = offsetStr.trim().match(/^([\d.]+)s$/);
  return match ? Number(match[1]) : null;
}

function getMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const map = {
    '.mp4': 'video/mp4',
    '.mov': 'video/mov',
    '.webm': 'video/webm',
    '.mkv': 'video/mp4',
    '.avi': 'video/avi',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.m4a': 'audio/mp4',
  };
  return map[ext] || 'video/mp4';
}

async function uploadAndWait(ai, filePath, mimeType) {
  const uploaded = await ai.files.upload({
    file: filePath,
    config: { mimeType },
  });

  let current = await ai.files.get({ name: uploaded.name || '' });
  let attempts = 0;
  while (current.state === 'PROCESSING' && attempts < 60) {
    await new Promise((r) => setTimeout(r, 2500));
    current = await ai.files.get({ name: uploaded.name || '' });
    attempts++;
  }
  if (current.state === 'FAILED') {
    throw new Error('Gemini file processing failed.');
  }
  return current;
}

function extractWordAnnotations(interaction) {
  const words = [];
  for (const step of interaction?.steps ?? []) {
    if (step.type !== 'model_output') continue;
    for (const item of step.content ?? []) {
      if (item.type !== 'text') continue;
      for (const ann of item.annotations ?? []) {
        if (ann.type === 'word_info' && ann.text) {
          const start = parseOffsetSeconds(ann.start_offset);
          const end = parseOffsetSeconds(ann.end_offset);
          if (start !== null && end !== null) {
            words.push({
              text: ann.text,
              start,
              end,
              speaker: ann.speaker || undefined,
            });
          }
        }
      }
    }
  }
  return words;
}

/**
 * Normalizes segments and token timestamps so karaoke playback is always monotonic and glitch-free.
 */
function normalizeSegments(rawSegments, durationSec) {
  const maxDur = durationSec > 0 ? durationSec : 300;
  const cleaned = [];

  for (let i = 0; i < rawSegments.length; i++) {
    const seg = rawSegments[i];
    let start = Math.max(0, Math.min(maxDur, Number(seg.start) || 0));
    let end = Math.max(start + 0.25, Math.min(maxDur, Number(seg.end) || start + 2));

    if (cleaned.length > 0 && start < cleaned[cleaned.length - 1].end) {
      // Keep non-overlapping cleanly
      const prev = cleaned[cleaned.length - 1];
      if (start < prev.start + 0.2) {
        start = prev.end;
      } else {
        prev.end = start;
      }
      if (end <= start) end = Math.min(maxDur, start + 0.5);
    }

    const tokens = Array.isArray(seg.tokens) && seg.tokens.length > 0
      ? seg.tokens
      : [{ surface: seg.jp, furigana: seg.furigana || '', romaji: seg.romaji || '', start, end }];

    const normTokens = [];
    const segDur = Math.max(0.2, end - start);
    let cursor = start;

    for (let t = 0; t < tokens.length; t++) {
      const tok = tokens[t];
      const fallbackDur = segDur / tokens.length;
      let tStart = Number.isFinite(tok.start) ? tok.start : cursor;
      let tEnd = Number.isFinite(tok.end) ? tok.end : tStart + fallbackDur;

      tStart = Math.max(start, Math.min(end, tStart));
      if (tStart < cursor) tStart = cursor;
      tEnd = Math.max(tStart + 0.05, Math.min(end, tEnd));
      if (t === tokens.length - 1 && tEnd < end) {
        tEnd = end;
      }
      cursor = tEnd;

      normTokens.push({
        surface: String(tok.surface || ''),
        furigana: String(tok.furigana || ''),
        romaji: String(tok.romaji || ''),
        start: Number(tStart.toFixed(3)),
        end: Number(tEnd.toFixed(3)),
      });
    }

    cleaned.push({
      id: `seg-${i + 1}`,
      start: Number(start.toFixed(3)),
      end: Number(end.toFixed(3)),
      jp: String(seg.jp || '').trim(),
      furigana: String(seg.furigana || '').trim(),
      romaji: String(seg.romaji || '').trim(),
      vi: String(seg.vi || '').trim(),
      tokens: normTokens,
    });
  }

  return cleaned;
}

/**
 * Analyzes a Japanese video using Gemini API:
 * 1) Extracts word-level timestamps via gemini-3.5-transcribe (when audio exists)
 * 2) Generates segmented Furigana, Romaji, Karaoke tokens, and Vietnamese translation via gemini-4-hydrogen
 */
export async function analyzeJapaneseVideo({
  apiKey,
  videoPath,
  audioPath = null,
  duration = 0,
  onProgress = () => {},
}) {
  if (!apiKey) {
    throw new Error('Thiếu GEMINI_API_KEY. Vui lòng nhập API key trong cài đặt.');
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { apiVersion: 'v1beta', timeout: 300_000 },
  });

  const uploadedHandles = [];

  try {
    let transcriptText = '';
    let wordTimings = [];
    let audioFile = null;

    // Stage 1: Word-level ASR transcription via gemini-3.5-transcribe
    if (audioPath) {
      onProgress('Đang tải âm thanh lên Gemini Transcribe...');
      audioFile = await uploadAndWait(ai, audioPath, 'audio/mpeg');
      uploadedHandles.push(audioFile.name);

      onProgress('Đang nhận diện giọng nói tiếng Nhật theo từng từ...');
      try {
        const asrInteraction = await ai.interactions.create({
          model: 'gemini-3.5-transcribe',
          input: [
            {
              type: 'audio',
              uri: audioFile.uri,
              mime_type: audioFile.mimeType || 'audio/mpeg',
            },
          ],
          generation_config: {
            transcription_config: {
              language_codes: ['ja-JP'],
              mode: {
                type: 'verbatim',
                timestamp_granularities: ['word'],
              },
            },
          },
        });
        transcriptText = asrInteraction.output_text || '';
        wordTimings = extractWordAnnotations(asrInteraction);
      } catch (asrErr) {
        console.warn('ASR stage warning (falling back to multimodal):', asrErr.message);
      }
    }

    // Stage 2: Reuse lightweight audio file when speech was transcribed (saves huge upload/token overhead),
    // and only upload full video if no speech transcript was detected (e.g. silent video with on-screen text).
    let mediaInput;
    if (audioFile && (transcriptText.trim().length > 0 || wordTimings.length > 0)) {
      mediaInput = {
        type: 'audio',
        uri: audioFile.uri,
        mime_type: audioFile.mimeType || 'audio/mpeg',
      };
    } else {
      onProgress('Đang tải video lên Gemini để phân tích Furigana & dịch tiếng Việt...');
      const videoFile = await uploadAndWait(ai, videoPath, getMimeType(videoPath));
      uploadedHandles.push(videoFile.name);
      mediaInput = {
        type: 'video',
        uri: videoFile.uri,
        mime_type: videoFile.mimeType || 'video/mp4',
      };
    }

    onProgress('Đang tách câu, gắn Furigana, Romaji & đồng bộ Karaoke...');

    const wordTimingSummary =
      wordTimings.length > 0
        ? `\nWord-level ASR timestamps (in seconds) from audio:\n${JSON.stringify(
            wordTimings.slice(0, 400)
          )}\nRaw ASR transcript:\n${transcriptText}\n`
        : transcriptText
        ? `\nASR transcript:\n${transcriptText}\n`
        : '';

    const prompt = `You are an expert Japanese-Vietnamese language educator creating TikTok-ready synchronized Furigana karaoke subtitles.

Analyze the uploaded Japanese video (total duration: ${duration.toFixed(2)}s) — listen carefully to all Japanese speech and also read any prominent on-screen Japanese text if speech is sparse.
${wordTimingSummary}
Task:
1. Break the Japanese speech into short, natural TikTok subtitle segments (ideally 4 to 16 Japanese characters per segment, 1-2 lines max on mobile, never exceeding ~5 seconds per segment).
2. For each segment, output:
   - start, end (in seconds, strictly aligned to the actual spoken audio timestamps / ASR word offsets)
   - jp: natural Japanese text (Kanji + Kana, proper punctuation)
   - furigana: full hiragana reading of the entire segment
   - romaji: clean Hepburn romaji with spaces between words (lowercase, macrons or standard aa/ii/uu/ee/oo/ou)
   - vi: natural, accurate, idiomatic Vietnamese translation
   - tokens: break jp into word/morpheme tokens (e.g., content words + particles). Each token MUST have:
     * surface: exact substring from jp (concatenating all token surfaces equals jp without losing characters)
     * furigana: hiragana reading ONLY if surface contains Kanji (otherwise empty string "")
     * romaji: Hepburn romaji for that token
     * start, end: exact start and end timestamps in seconds synced to the spoken audio (monotonically increasing within [segment.start, segment.end]).

Important rules:
- Use the word-level ASR timestamps above as your primary timing anchor whenever available.
- Ensure timestamps never exceed ${duration > 0 ? duration.toFixed(2) : 'the video duration'} seconds.
- Do NOT invent quiz options or commentary; transcribe and translate only what is actually spoken/shown in the video.`;

    const modelCandidates = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
    let interaction = null;
    let lastErr = null;

    for (const modelName of modelCandidates) {
      try {
        onProgress(`Đang tách câu, gắn Furigana & dịch (${modelName})...`);
        interaction = await ai.interactions.create({
          model: modelName,
          input: [
            mediaInput,
            { type: 'text', text: prompt },
          ],
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: RESPONSE_JSON_SCHEMA,
          },
        });
        break;
      } catch (err) {
        lastErr = err;
        const msg = String(err?.message || '').toLowerCase();
        const status = Number(err?.status || err?.statusCode || 0);
        const isRetryable =
          status === 429 ||
          status >= 500 ||
          msg.includes('429') ||
          msg.includes('503') ||
          msg.includes('rate limit') ||
          msg.includes('high demand') ||
          msg.includes('unavailable') ||
          msg.includes('timeout');
        if (!isRetryable || modelName === modelCandidates[modelCandidates.length - 1]) {
          throw err;
        }
        console.warn(`Model ${modelName} unavailable (${status || err.message}), falling back to next model...`);
      }
    }

    if (!interaction) {
      throw lastErr || new Error('Không thể gọi Gemini API.');
    }

    const rawText = (interaction.output_text || '{}')
      .trim()
      .replace(/^```json\s*/i, '')
      .replace(/```$/i, '')
      .trim();
    const parsed = AnalysisResultSchema.parse(JSON.parse(rawText));
    const segments = normalizeSegments(parsed.segments, duration);

    return {
      title_vi: parsed.title_vi,
      segments,
      wordTimingsCount: wordTimings.length,
    };
  } finally {
    // Best-effort cleanup of uploaded Gemini Files
    for (const name of uploadedHandles) {
      if (!name) continue;
      try {
        await ai.files.delete({ name });
      } catch {
        // Ignore cleanup errors
      }
    }
  }
}

export { fs };
