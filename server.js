import 'dotenv/config';
import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { probeVideo, extractAudio } from './src/media.js';
import { analyzeJapaneseVideo } from './src/gemini.js';
import { generateJapaneseDubbing } from './src/dubbing.js';
import { exportTikTokVideo } from './src/exporter.js';
import { DEFAULT_CONFIG, FIXED_BRAND } from './public/shared/renderer.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3456);
const PROJECTS_DIR = path.join(__dirname, 'projects');
const PUBLIC_DIR = path.join(__dirname, 'public');
const ENV_PATH = path.join(__dirname, '.env');
const DEFAULT_LOGO_URL = FIXED_BRAND.logoUrl;
const DEFAULT_LOGO_PATH = path.join(PUBLIC_DIR, 'assets', 'ippo-logo.jpg');

fs.mkdirSync(PROJECTS_DIR, { recursive: true });

const app = express();
app.use(express.json({ limit: '10mb' }));
app.use(express.static(PUBLIC_DIR));
app.use('/projects-media', express.static(PROJECTS_DIR));

const jobs = new Map();
const JOB_TTL_MS = 30 * 60 * 1000;

function pruneJobs() {
  const now = Date.now();
  for (const [id, job] of jobs) {
    if (job.status !== 'running' && now - job.updatedAt > JOB_TTL_MS) {
      jobs.delete(id);
    }
  }
  if (jobs.size > 100) {
    const oldest = [...jobs.entries()]
      .filter(([, j]) => j.status !== 'running')
      .sort((a, b) => a[1].updatedAt - b[1].updatedAt);
    for (const [id] of oldest.slice(0, jobs.size - 100)) {
      jobs.delete(id);
    }
  }
}

function createJob(type) {
  pruneJobs();
  const id = crypto.randomUUID();
  const job = {
    id,
    type,
    status: 'running',
    progress: 0,
    message: 'Đang khởi tạo...',
    result: null,
    error: null,
    updatedAt: Date.now(),
  };
  jobs.set(id, job);
  return job;
}

function mergeConfig(base = {}, patch = {}) {
  return {
    ...DEFAULT_CONFIG,
    ...base,
    ...patch,
    brandName: FIXED_BRAND.brandName,
    brandSub: FIXED_BRAND.brandSub,
  };
}

function projectDir(id) {
  const safe = String(id).replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safe) throw new Error('Mã project không hợp lệ.');
  return path.join(PROJECTS_DIR, safe);
}

async function readProject(id) {
  const file = path.join(projectDir(id), 'project.json');
  const raw = await fsp.readFile(file, 'utf-8');
  const project = JSON.parse(raw);
  project.logoUrl = DEFAULT_LOGO_URL;
  project.config = mergeConfig(project.config);
  return project;
}

async function writeProject(id, data) {
  const dir = projectDir(id);
  await fsp.mkdir(dir, { recursive: true });
  const file = path.join(dir, 'project.json');
  await fsp.writeFile(file, JSON.stringify(data, null, 2), 'utf-8');
}

const uploadStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    const id = req.params.id || crypto.randomBytes(6).toString('hex');
    req.generatedProjectId = id;
    const dir = projectDir(id);
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase() || '.mp4';
    cb(null, `source${ext}`);
  },
});

const upload = multer({
  storage: uploadStorage,
  limits: { fileSize: 500 * 1024 * 1024 },
});

app.get('/api/status', (req, res) => {
  const hasKey = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 8);
  res.json({ hasApiKey: hasKey });
});

app.post('/api/config/key', async (req, res) => {
  const apiKey = String(req.body?.apiKey || '').trim();
  if (!apiKey) {
    return res.status(400).json({ error: 'API key không được để trống.' });
  }
  process.env.GEMINI_API_KEY = apiKey;

  let envContent = '';
  if (fs.existsSync(ENV_PATH)) {
    envContent = await fsp.readFile(ENV_PATH, 'utf-8');
    if (/^GEMINI_API_KEY=.*$/m.test(envContent)) {
      envContent = envContent.replace(/^GEMINI_API_KEY=.*$/m, `GEMINI_API_KEY=${apiKey}`);
    } else {
      envContent = `${envContent.trim()}\nGEMINI_API_KEY=${apiKey}\n`;
    }
  } else {
    envContent = `GEMINI_API_KEY=${apiKey}\n`;
  }
  await fsp.writeFile(ENV_PATH, envContent.trimStart(), 'utf-8');
  res.json({ ok: true, hasApiKey: true });
});

app.post('/api/upload', upload.single('video'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Chưa chọn file video.' });
    }
    const id = req.generatedProjectId;
    const videoPath = req.file.path;
    const meta = await probeVideo(videoPath);
    const filename = path.basename(videoPath);

    const project = {
      id,
      originalName: req.file.originalname,
      videoFilename: filename,
      videoUrl: `/projects-media/${id}/${filename}`,
      logoFilename: null,
      logoUrl: DEFAULT_LOGO_URL,
      dubFilename: null,
      dubUrl: null,
      exportFilename: null,
      exportUrl: null,
      meta,
      title_vi: 'Học tiếng Nhật qua Video',
      config: { ...DEFAULT_CONFIG, playbackRate: 1.0 },
      segments: [],
      createdAt: new Date().toISOString(),
    };

    await writeProject(id, project);
    res.json(project);
  } catch (err) {
    console.error('Upload error:', err);
    res.status(500).json({ error: err.message || 'Lỗi tải video.' });
  }
});

app.get('/api/projects/:id', async (req, res) => {
  try {
    const project = await readProject(req.params.id);
    res.json(project);
  } catch {
    res.status(404).json({ error: 'Không tìm thấy project.' });
  }
});

app.put('/api/projects/:id', async (req, res) => {
  try {
    const id = req.params.id;
    const project = await readProject(id);
    if (req.body.config) {
      project.config = mergeConfig(project.config, req.body.config);
    }
    if (Array.isArray(req.body.segments)) {
      project.segments = req.body.segments;
    }
    if (typeof req.body.title_vi === 'string') {
      project.title_vi = req.body.title_vi;
    }
    await writeProject(id, project);
    res.json(project);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/projects/:id/analyze', async (req, res) => {
  try {
    const id = req.params.id;
    const project = await readProject(id);
    const apiKey = String(req.body?.apiKey || process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
      return res.status(400).json({ error: 'Vui lòng nhập Gemini API Key trước khi phân tích.' });
    }

    const direction = req.body?.direction || project.config?.direction || 'ja-to-vi';
    const isDubMode = direction === 'vi-to-ja' || direction === 'en-to-ja';
    const dubEnabled =
      typeof req.body?.dubEnabled === 'boolean'
        ? req.body.dubEnabled
        : project.config?.dubEnabled !== false;
    const shouldDub = isDubMode && dubEnabled;
    const dubVoice = req.body?.dubVoice || project.config?.dubVoice || 'ja-JP-NanamiNeural';
    const dubRate = Number(req.body?.dubRate || project.config?.dubRate || 1.0);

    project.config = { ...project.config, direction, dubEnabled, dubVoice, dubRate };
    await writeProject(id, project);

    const job = createJob('analyze');
    res.json({ jobId: job.id });

    const dir = projectDir(id);
    const videoPath = path.join(dir, project.videoFilename);
    const audioPath = path.join(dir, 'extracted.mp3');

    (async () => {
      try {
        let usableAudio = null;
        if (project.meta?.hasAudio) {
          job.progress = 12;
          job.message = 'Đang tách âm thanh từ video...';
          await extractAudio(videoPath, audioPath);
          usableAudio = audioPath;
        }

        job.progress = 30;
        const analysis = await analyzeJapaneseVideo({
          apiKey,
          videoPath,
          audioPath: usableAudio,
          duration: project.meta?.duration || 0,
          direction,
          onProgress: (msg) => {
            job.message = msg;
            job.progress = Math.min(shouldDub ? 72 : 90, job.progress + 14);
          },
        });

        let finalSegments = analysis.segments;
        let dubFilename = null;
        let dubUrl = null;

        if (shouldDub && finalSegments.length > 0) {
          job.progress = 76;
          job.message = 'Đang tạo giọng lồng tiếng Nhật tự nhiên...';
          const dubRes = await generateJapaneseDubbing({
            segments: finalSegments,
            workDir: dir,
            totalDuration: project.meta?.duration || 0,
            voice: dubVoice,
            dubRate,
            onProgress: (pct, msg) => {
              job.progress = Math.min(98, 76 + Math.round(pct * 0.22));
              job.message = msg;
            },
          });
          finalSegments = dubRes.segments;
          dubFilename = dubRes.dubFilename;
          dubUrl = `/projects-media/${id}/${dubFilename}?t=${Date.now()}`;
        }

        const latest = await readProject(id);
        latest.title_vi = analysis.title_vi || latest.title_vi;
        latest.segments = finalSegments;
        if (dubFilename) {
          latest.dubFilename = dubFilename;
          latest.dubUrl = dubUrl;
        }
        await writeProject(id, latest);

        job.status = 'completed';
        job.progress = 100;
        job.message = shouldDub
          ? `Hoàn tất! Đã dịch & lồng tiếng Nhật ${finalSegments.length} câu.`
          : `Hoàn tất! Đã tạo ${finalSegments.length} câu phụ đề (giữ nguyên âm thanh gốc).`;
        job.result = latest;
      } catch (err) {
        console.error('Analyze error:', err);
        job.status = 'failed';
        job.error = err.message || 'Lỗi phân tích video bằng Gemini.';
      }
    })();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/projects/:id/dub', async (req, res) => {
  try {
    const id = req.params.id;
    const project = await readProject(id);
    if (req.body?.config) {
      project.config = mergeConfig(project.config, req.body.config);
    }
    if (Array.isArray(req.body?.segments)) {
      project.segments = req.body.segments;
    }
    await writeProject(id, project);

    const job = createJob('dub');
    res.json({ jobId: job.id });

    const dir = projectDir(id);
    (async () => {
      try {
        const dubRes = await generateJapaneseDubbing({
          segments: project.segments,
          workDir: dir,
          totalDuration: project.meta?.duration || 0,
          voice: project.config?.dubVoice || 'ja-JP-NanamiNeural',
          dubRate: Number(project.config?.dubRate || 1.0),
          onProgress: (pct, msg) => {
            job.progress = pct;
            job.message = msg;
          },
        });

        const latest = await readProject(id);
        latest.segments = dubRes.segments;
        latest.dubFilename = dubRes.dubFilename;
        latest.dubUrl = `/projects-media/${id}/${dubRes.dubFilename}?t=${Date.now()}`;
        await writeProject(id, latest);

        job.status = 'completed';
        job.progress = 100;
        job.message = 'Đã tạo xong giọng lồng tiếng Nhật!';
        job.result = latest;
      } catch (err) {
        console.error('Dub error:', err);
        job.status = 'failed';
        job.error = err.message || 'Lỗi tạo giọng lồng tiếng Nhật.';
      }
    })();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/projects/:id/export', async (req, res) => {
  try {
    const id = req.params.id;
    const project = await readProject(id);
    if (req.body?.config) {
      project.config = mergeConfig(project.config, req.body.config);
    }
    if (Array.isArray(req.body?.segments)) {
      project.segments = req.body.segments;
    }
    await writeProject(id, project);

    const job = createJob('export');
    res.json({ jobId: job.id });

    const dir = projectDir(id);
    const videoPath = path.join(dir, project.videoFilename);
    const exportFilename = `tiktok_sub_${Date.now()}.mp4`;
    const outputPath = path.join(dir, exportFilename);
    const logoPath = DEFAULT_LOGO_PATH;
    const isDubMode = project.config?.direction === 'vi-to-ja' || project.config?.direction === 'en-to-ja';
    const shouldDub = isDubMode && project.config?.dubEnabled !== false;
    const dubAudioPath =
      shouldDub && project.dubFilename
        ? path.join(dir, project.dubFilename)
        : null;

    (async () => {
      try {
        job.message = 'Đang render khung hình 1080×1920 & ghép FFmpeg...';
        await exportTikTokVideo({
          project,
          videoPath,
          outputPath,
          duration: project.meta?.duration || 10,
          hasAudio: project.meta?.hasAudio ?? true,
          logoPath,
          dubAudioPath,
          onProgress: (pct, frame, total) => {
            job.progress = pct;
            job.message = `Đang xuất video TikTok: ${pct}% (${frame}/${total} frames)`;
          },
        });

        const latest = await readProject(id);
        latest.exportFilename = exportFilename;
        latest.exportUrl = `/projects-media/${id}/${exportFilename}`;
        await writeProject(id, latest);

        job.status = 'completed';
        job.progress = 100;
        job.message = 'Xuất video MP4 hoàn tất!';
        job.result = { exportUrl: latest.exportUrl, filename: exportFilename };
      } catch (err) {
        console.error('Export error:', err);
        job.status = 'failed';
        job.error = err.message || 'Lỗi xuất video MP4.';
      }
    })();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/jobs/:jobId', (req, res) => {
  const job = jobs.get(req.params.jobId);
  if (!job) return res.status(404).json({ error: 'Không tìm thấy tác vụ.' });
  res.json(job);
});

app.get('/api/projects/:id/download', async (req, res) => {
  try {
    const project = await readProject(req.params.id);
    if (!project.exportFilename) {
      return res.status(404).json({ error: 'Chưa xuất video.' });
    }
    const filePath = path.join(projectDir(req.params.id), project.exportFilename);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'File xuất không tồn tại.' });
    }
    const baseName = path.parse(project.originalName || 'video').name;
    res.download(filePath, `${baseName}_tiktok_sub.mp4`);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

function toSrtTime(sec) {
  const ms = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const rem = ms % 1000;
  const p = (n, d = 2) => String(n).padStart(d, '0');
  return `${p(h)}:${p(m)}:${p(s)},${p(rem, 3)}`;
}

app.get('/api/projects/:id/srt', async (req, res) => {
  try {
    const project = await readProject(req.params.id);
    const lines = (project.segments || []).map((seg, idx) => {
      const body = [seg.jp, seg.romaji, seg.vi].filter(Boolean).join('\n');
      return `${idx + 1}\n${toSrtTime(seg.start)} --> ${toSrtTime(seg.end)}\n${body}\n`;
    });
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="subtitles_${req.params.id}.srt"`);
    res.send(lines.join('\n'));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`JP TikTok Sub Studio đang chạy tại: http://localhost:${PORT}`);
});
