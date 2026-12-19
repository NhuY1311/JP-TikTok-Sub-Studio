import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import ffmpegPath from 'ffmpeg-static';
import ffprobeStatic from 'ffprobe-static';

const execFileAsync = promisify(execFile);
const ffprobePath = ffprobeStatic.path;
const EXEC_OPTS = { maxBuffer: 10 * 1024 * 1024 };

/**
 * Probes media duration (seconds) using ffprobe.
 */
export async function probeDuration(filePath) {
  const { stdout } = await execFileAsync(ffprobePath, [
    '-v', 'quiet',
    '-print_format', 'json',
    '-show_format',
    filePath,
  ], EXEC_OPTS);
  const data = JSON.parse(stdout);
  return Number(data.format?.duration || 0);
}

/**
 * Probes video metadata (duration, resolution, fps, audio presence) using ffprobe.
 */
export async function probeVideo(filePath) {
  const { stdout } = await execFileAsync(ffprobePath, [
    '-v', 'quiet',
    '-print_format', 'json',
    '-show_format',
    '-show_streams',
    filePath,
  ], EXEC_OPTS);

  const data = JSON.parse(stdout);
  const videoStream = (data.streams || []).find((s) => s.codec_type === 'video');
  const audioStream = (data.streams || []).find((s) => s.codec_type === 'audio');

  let fps = 30;
  if (videoStream?.r_frame_rate) {
    const [num, den] = videoStream.r_frame_rate.split('/').map(Number);
    if (num > 0 && den > 0) {
      fps = Math.min(60, Math.max(15, Math.round((num / den) * 100) / 100));
    }
  }

  const duration = Number(data.format?.duration || videoStream?.duration || 0);
  return {
    duration,
    width: Number(videoStream?.width || 1080),
    height: Number(videoStream?.height || 1920),
    fps,
    hasAudio: Boolean(audioStream),
  };
}

/**
 * Extracts a lightweight 16kHz mono MP3 audio file from a video for fast Gemini transcription.
 */
export async function extractAudio(videoPath, outAudioPath) {
  await execFileAsync(ffmpegPath, [
    '-y',
    '-i', videoPath,
    '-vn',
    '-ac', '1',
    '-ar', '16000',
    '-b:a', '64k',
    outAudioPath,
  ], EXEC_OPTS);
  return outAudioPath;
}
