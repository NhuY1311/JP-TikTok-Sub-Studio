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
  source_text: z.string().optional().default(''),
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
          vi: { type: 'string', description: 'Natural, concise Vietnamese translation (or Vietnamese transcript when source is Vietnamese).' },
          source_text: { type: 'string', description: 'Original source speech transcript (especially for English-to-Japanese mode).' },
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
  while (current.state === 'PROCESSING' && attempts < 24) {
    await new Promise((r) => setTimeout(r, 2500));
    current = await ai.files.get({ name: uploaded.name || '' });
    attempts++;
  }
  if (current.state === 'FAILED') {
    throw new Error('Gemini xử lý file thất bại.');
  }
  if (current.state === 'PROCESSING') {
    throw new Error('Gemini xử lý file quá lâu (timeout 60s). Vui lòng thử lại.');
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
      source_text: String(seg.source_text || '').trim(),
      tokens: normTokens,
    });
  }

  return cleaned;
}

const MODEL_CANDIDATES = [
  { model: 'gemini-3.1-flash-lite', thinking: 'minimal' },
  { model: 'gemini-3.5-flash-lite', thinking: 'minimal' },
  { model: 'gemini-4-hydrogen', thinking: 'low' },
];

function isRetryableModelError(err) {
  const msg = String(err?.message || '').toLowerCase();
  const status = Number(err?.status || err?.statusCode || 0);
  return (
    status === 429 ||
    status >= 500 ||
    msg.includes('429') ||
    msg.includes('503') ||
    msg.includes('rate limit') ||
    msg.includes('high demand') ||
    msg.includes('unavailable') ||
    msg.includes('timeout') ||
    msg.includes('aborted')
  );
}

function chunkWordTimings(words, maxChunkSec = 55, maxWords = 110) {
  if (!words.length) return [];
  const chunks = [];
  let current = [];
  let chunkStart = words[0].start;

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const prev = current[current.length - 1];
    const gap = prev ? w.start - prev.end : 0;
    const elapsed = w.end - chunkStart;

    const shouldBreak =
      current.length > 0 &&
      (current.length >= maxWords ||
        elapsed >= maxChunkSec ||
        (elapsed >= maxChunkSec * 0.65 && gap >= 0.35));

    if (shouldBreak) {
      chunks.push(current);
      current = [];
      chunkStart = w.start;
    }
    current.push(w);
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

function buildCompactWords(words) {
  return JSON.stringify(words.map((w) => [Number(w.start.toFixed(2)), Number(w.end.toFixed(2)), w.text]));
}

function buildDirectionPrompt({ isViToJa, isEnToJa, duration, wordBlock, chunkLabel = '' }) {
  const rangeNote = chunkLabel ? ` (section ${chunkLabel})` : '';
  if (isViToJa) {
    return `You are an expert Vietnamese-to-Japanese video dubbing translator and TikTok language educator.

Translate this Vietnamese speech${rangeNote} (video duration: ${duration.toFixed(2)}s) into natural spoken Japanese suitable for voice dubbing.
${wordBlock}
Task:
1. Group ALL words in this section from start to end (do NOT stop early or skip later words) into natural, concise TikTok segments (roughly 1.5–4.5 seconds each).
2. Translate each Vietnamese segment into natural, conversational spoken Japanese that fits comfortably inside [start, end].
3. For each segment, output:
   - start, end (seconds, strictly aligned to the word timestamps)
   - vi: accurate Vietnamese transcript
   - source_text: same as vi
   - jp: natural spoken Japanese translation (Kanji + Kana, proper punctuation)
   - furigana: full hiragana reading of jp
   - romaji: clean Hepburn romaji with spaces between words
   - tokens: word/morpheme tokens concatenating exactly to jp; furigana="" if no Kanji; monotonic start/end inside [segment.start, segment.end].
Never exceed ${duration > 0 ? duration.toFixed(2) : 'video duration'} seconds. Do NOT invent quiz options.`;
  }
  if (isEnToJa) {
    return `You are an expert English-to-Japanese video dubbing translator and TikTok language educator for Vietnamese learners.

Translate this English speech${rangeNote} (video duration: ${duration.toFixed(2)}s) into natural spoken Japanese suitable for voice dubbing, plus concise Vietnamese meaning.
${wordBlock}
Task:
1. Group ALL words in this section from start to end (do NOT stop early or skip later words) into natural, concise TikTok segments (roughly 1.5–4.5 seconds each).
2. For each segment, output:
   - start, end (seconds, strictly aligned to the word timestamps)
   - source_text: accurate English transcript
   - vi: natural, concise Vietnamese translation
   - jp: natural spoken Japanese translation (Kanji + Kana, proper punctuation)
   - furigana: full hiragana reading of jp
   - romaji: clean Hepburn romaji with spaces between words
   - tokens: word/morpheme tokens concatenating exactly to jp; furigana="" if no Kanji; monotonic start/end inside [segment.start, segment.end].
Never exceed ${duration > 0 ? duration.toFixed(2) : 'video duration'} seconds. Do NOT invent quiz options.`;
  }
  return `You are an expert Japanese-Vietnamese language educator creating TikTok-ready synchronized Furigana karaoke subtitles.

Convert this Japanese speech${rangeNote} (video duration: ${duration.toFixed(2)}s) into short TikTok subtitle segments with Furigana, Romaji, and Vietnamese translation.
${wordBlock}
Task:
1. Group ALL words in this section from start to end (do NOT stop early or skip later words) into short TikTok subtitle segments (4–16 Japanese characters per segment, max ~5s).
2. For each segment, output:
   - start, end (seconds, strictly aligned to the word timestamps)
   - jp: natural Japanese text (Kanji + Kana, proper punctuation)
   - furigana: full hiragana reading of the entire segment
   - romaji: clean Hepburn romaji with spaces between words
   - vi: natural, accurate Vietnamese translation
   - tokens: word/morpheme tokens concatenating exactly to jp; furigana="" if no Kanji; exact monotonic start/end inside [segment.start, segment.end].
Never exceed ${duration > 0 ? duration.toFixed(2) : 'video duration'} seconds. Do NOT invent quiz options.`;
}

async function callWithFallback(ai, input, onProgress, labelPrefix = '', preferredState = { model: MODEL_CANDIDATES[0].model }, timeoutMs = 30_000) {
  const orderedCandidates = [
    ...MODEL_CANDIDATES.filter((c) => c.model === preferredState.model),
    ...MODEL_CANDIDATES.filter((c) => c.model !== preferredState.model),
  ];
  let lastErr = null;
  for (let idx = 0; idx < orderedCandidates.length; idx++) {
    const cand = orderedCandidates[idx];
    let timer;
    try {
      onProgress(`${labelPrefix}(${cand.model})...`);
      const apiPromise = ai.interactions.create({
        model: cand.model,
        input,
        generation_config: { thinking_level: cand.thinking },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: RESPONSE_JSON_SCHEMA,
        },
      });
      const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Timeout waiting for ${cand.model} after ${Math.round(timeoutMs / 1000)}s`)),
          timeoutMs
        );
      });
      const interaction = await Promise.race([apiPromise, timeoutPromise]);
      clearTimeout(timer);
      const rawText = (interaction.output_text || '{}')
        .trim()
        .replace(/^```json\s*/i, '')
        .replace(/```$/i, '')
        .trim();
      const parsed = AnalysisResultSchema.parse(JSON.parse(rawText));
      preferredState.model = cand.model;
      return parsed;
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (!isRetryableModelError(err) || idx === orderedCandidates.length - 1) {
        throw err;
      }
      console.warn(`Model ${cand.model} unavailable (${err?.status || err?.message}), falling back...`);
    }
  }
  throw lastErr || new Error('Không thể gọi Gemini API.');
}

/**
 * Analyzes a video using Gemini API:
 * 1) Extracts word-level timestamps via gemini-3.5-transcribe (when audio exists)
 * 2) Generates complete Furigana, Romaji, Karaoke tokens, and translations via fast chunked calls
 */
export async function analyzeJapaneseVideo({
  apiKey,
  videoPath,
  audioPath = null,
  duration = 0,
  direction = 'ja-to-vi',
  onProgress = () => {},
}) {
  if (!apiKey) {
    throw new Error('Thiếu GEMINI_API_KEY. Vui lòng nhập API key trong cài đặt.');
  }
  const isViToJa = direction === 'vi-to-ja';
  const isEnToJa = direction === 'en-to-ja';
  const asrLang = isViToJa ? 'vi-VN' : isEnToJa ? 'en-US' : 'ja-JP';

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      apiVersion: 'v1beta',
      timeout: 45_000,
      retryOptions: { attempts: 1 },
    },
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

      onProgress(
        isViToJa
          ? 'Đang nhận diện giọng nói tiếng Việt theo từng từ...'
          : isEnToJa
          ? 'Đang nhận diện giọng nói tiếng Anh theo từng từ...'
          : 'Đang nhận diện giọng nói tiếng Nhật theo từng từ...'
      );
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
              language_codes: [asrLang],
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

    // Stage 2A: Fast chunked text-only structuring when wordTimings succeeded (covers 100% of long videos fast!)
    const preferredState = { model: MODEL_CANDIDATES[0].model };
    let titleVi = 'Học tiếng Nhật qua Video';
    let rawSegments = [];

    if (wordTimings.length > 0) {
      const chunks = chunkWordTimings(wordTimings, 75, 130);
      const results = new Array(chunks.length);
      let completed = 0;

      // Process 2 chunks concurrently (fast while gentle on Free Tier RPM)
      for (let base = 0; base < chunks.length; base += 2) {
        const batch = chunks.slice(base, base + 2);
        await Promise.all(
          batch.map(async (chunk, offset) => {
            const i = base + offset;
            const cStart = chunk[0].start.toFixed(1);
            const cEnd = chunk[chunk.length - 1].end.toFixed(1);
            const wordBlock = `Word timestamps [start,end,"word"]:\n${buildCompactWords(chunk)}\n`;
            const prompt = buildDirectionPrompt({
              isViToJa,
              isEnToJa,
              duration,
              wordBlock,
              chunkLabel: `${cStart}s–${cEnd}s (${i + 1}/${chunks.length})`,
            });

            const parsed = await callWithFallback(
              ai,
              prompt,
              onProgress,
              chunks.length > 1
                ? `Đang dịch & gắn Furigana đoạn ${Math.min(chunks.length, completed + 1)}/${chunks.length} (${cStart}s–${cEnd}s) `
                : 'Đang tách câu, gắn Furigana & dịch ',
              preferredState,
              30_000
            );
            completed++;
            results[i] = parsed;
          })
        );
      }

      results.forEach((parsed, i) => {
        if (!parsed) return;
        if (i === 0 && parsed.title_vi) titleVi = parsed.title_vi;
        rawSegments.push(...parsed.segments);
      });
    } else {
      // Stage 2B: Multimodal fallback when ASR produced no words (silent video / music-heavy clip)
      let mediaInput;
      if (audioFile && transcriptText.trim().length > 0) {
        mediaInput = {
          type: 'audio',
          uri: audioFile.uri,
          mime_type: audioFile.mimeType || 'audio/mpeg',
        };
      } else {
        onProgress('Đang tải video lên Gemini để phân tích...');
        const videoFile = await uploadAndWait(ai, videoPath, getMimeType(videoPath));
        uploadedHandles.push(videoFile.name);
        mediaInput = {
          type: 'video',
          uri: videoFile.uri,
          mime_type: videoFile.mimeType || 'video/mp4',
        };
      }

      const wordBlock = transcriptText ? `ASR transcript:\n${transcriptText}\n` : '';
      const prompt = buildDirectionPrompt({ isViToJa, isEnToJa, duration, wordBlock });
      const parsed = await callWithFallback(
        ai,
        [mediaInput, { type: 'text', text: prompt }],
        onProgress,
        'Đang tách câu, gắn Furigana & dịch ',
        preferredState,
        45_000
      );
      titleVi = parsed.title_vi || titleVi;
      rawSegments = parsed.segments;
    }

    const segments = normalizeSegments(rawSegments, duration);

    return {
      title_vi: titleVi,
      segments,
      wordTimingsCount: wordTimings.length,
    };
  } catch (outerErr) {
    const rawMsg = String(outerErr?.message || outerErr || '');
    if (rawMsg.includes('ACCOUNT_STATE_INVALID') || rawMsg.includes('service account is deleted or disabled') || outerErr?.status === 401) {
      throw new Error('API Key Gemini hiện tại đã bị vô hiệu hóa hoặc tài khoản liên kết đã bị xóa (401 ACCOUNT_STATE_INVALID). Vui lòng tạo API Key mới tại aistudio.google.com rồi bấm "Cài đặt Gemini API Key" để cập nhật.');
    }
    throw outerErr;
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
