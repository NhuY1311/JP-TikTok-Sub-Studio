import {
  CANVAS_WIDTH,
  CANVAS_HEIGHT,
  DEFAULT_CONFIG,
  FIXED_BRAND,
  drawBackground,
  drawVideoFrame,
  drawOverlayFrame,
  findSegmentAtTime,
} from '/shared/renderer.js';

const state = {
  project: null,
  logoImage: null,
  defaultLogoImage: null,
  hasApiKey: false,
  saveTimer: null,
  showSafeZone: false,
  dirty: true,
  lastActiveSegIndex: -1,
};

function markDirty() {
  state.dirty = true;
}

const el = {
  apiKeyDot: document.getElementById('apiKeyDot'),
  apiKeyLabel: document.getElementById('apiKeyLabel'),
  btnApiKey: document.getElementById('btnApiKey'),
  apiKeyModal: document.getElementById('apiKeyModal'),
  apiKeyInput: document.getElementById('apiKeyInput'),
  btnSaveApiKey: document.getElementById('btnSaveApiKey'),
  btnCloseModal: document.getElementById('btnCloseModal'),

  videoInput: document.getElementById('videoInput'),
  videoInputCenter: document.getElementById('videoInputCenter'),
  emptyDropZone: document.getElementById('emptyDropZone'),
  phoneFrame: document.getElementById('phoneFrame'),
  previewCanvas: document.getElementById('previewCanvas'),
  sourceVideo: document.getElementById('sourceVideo'),
  dubAudio: document.getElementById('dubAudio'),
  chkSafeZone: document.getElementById('chkSafeZone'),

  dubPanel: document.getElementById('dubPanel'),
  dubControlsWrap: document.getElementById('dubControlsWrap'),
  btnDubOn: document.getElementById('btnDubOn'),
  btnDubOff: document.getElementById('btnDubOff'),
  cfgDubVoice: document.getElementById('cfgDubVoice'),
  cfgDubRate: document.getElementById('cfgDubRate'),
  cfgOrigVol: document.getElementById('cfgOrigVol'),
  btnRegenerateDub: document.getElementById('btnRegenerateDub'),
  dubStatusText: document.getElementById('dubStatusText'),

  btnPlayPause: document.getElementById('btnPlayPause'),
  scrubber: document.getElementById('scrubber'),
  timeDisplay: document.getElementById('timeDisplay'),
  previewSpeed: document.getElementById('previewSpeed'),

  btnAnalyzeAI: document.getElementById('btnAnalyzeAI'),
  analyzeProgressWrap: document.getElementById('analyzeProgressWrap'),
  analyzeProgressBar: document.getElementById('analyzeProgressBar'),
  analyzeProgressText: document.getElementById('analyzeProgressText'),

  btnExport: document.getElementById('btnExport'),
  exportProgressWrap: document.getElementById('exportProgressWrap'),
  exportProgressBar: document.getElementById('exportProgressBar'),
  exportProgressText: document.getElementById('exportProgressText'),
  downloadLink: document.getElementById('downloadLink'),

  btnAddSegment: document.getElementById('btnAddSegment'),
  btnDownloadSrt: document.getElementById('btnDownloadSrt'),
  btnExportJson: document.getElementById('btnExportJson'),
  importJsonInput: document.getElementById('importJsonInput'),
  segmentsList: document.getElementById('segmentsList'),

  cfgBrandName: document.getElementById('cfgBrandName'),
  cfgBrandSub: document.getElementById('cfgBrandSub'),
  cfgPlaybackRate: document.getElementById('cfgPlaybackRate'),
  cfgShowFurigana: document.getElementById('cfgShowFurigana'),
  cfgShowRomaji: document.getElementById('cfgShowRomaji'),
  cfgShowVietnamese: document.getElementById('cfgShowVietnamese'),
  cfgShowProgressBar: document.getElementById('cfgShowProgressBar'),
  cfgShowHeader: document.getElementById('cfgShowHeader'),
  cfgShowCounterBadge: document.getElementById('cfgShowCounterBadge'),
  cfgJpFontSize: document.getElementById('cfgJpFontSize'),
  cfgViFontSize: document.getElementById('cfgViFontSize'),
  cfgRomajiFontSize: document.getElementById('cfgRomajiFontSize'),
  cfgYOffset: document.getElementById('cfgYOffset'),
  valJpSize: document.getElementById('valJpSize'),
  valViSize: document.getElementById('valViSize'),
  valRomajiSize: document.getElementById('valRomajiSize'),
  valYOffset: document.getElementById('valYOffset'),
};

const ctx = el.previewCanvas.getContext('2d');

function formatClock(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

async function refreshApiStatus() {
  const res = await fetch('/api/status');
  const data = await res.json();
  state.hasApiKey = Boolean(data.hasApiKey);
  el.apiKeyDot.classList.toggle('ok', state.hasApiKey);
  el.apiKeyLabel.textContent = state.hasApiKey ? 'Gemini API: Đã kết nối' : 'Cài đặt Gemini API Key';
}

function scheduleSave() {
  markDirty();
  if (!state.project) return;
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(async () => {
    await fetch(`/api/projects/${state.project.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        config: state.project.config,
        segments: state.project.segments,
        title_vi: state.project.title_vi,
      }),
    });
  }, 350);
}

function loadProjectIntoUI(project) {
  state.project = project;
  localStorage.setItem('lastProjectId', project.id);

  el.emptyDropZone.classList.add('hidden');
  el.sourceVideo.src = project.videoUrl;
  el.sourceVideo.load();

  el.btnPlayPause.disabled = false;
  el.scrubber.disabled = false;
  el.btnAnalyzeAI.disabled = false;
  el.btnExport.disabled = false;
  el.btnAddSegment.disabled = false;
  el.btnDownloadSrt.disabled = false;
  el.btnExportJson.disabled = false;
  el.btnRegenerateDub.disabled = !(project.segments && project.segments.length > 0);

  if (project.exportUrl) {
    el.downloadLink.href = `/api/projects/${project.id}/download`;
    el.downloadLink.classList.remove('hidden');
  } else {
    el.downloadLink.classList.add('hidden');
  }

  project.config = {
    ...DEFAULT_CONFIG,
    ...(project.config || {}),
    brandName: FIXED_BRAND.brandName,
    brandSub: FIXED_BRAND.brandSub,
  };

  if (project.dubUrl) {
    el.dubAudio.src = project.dubUrl;
    el.dubAudio.load();
  } else {
    el.dubAudio.removeAttribute('src');
  }

  const logoSrc = FIXED_BRAND.logoUrl;
  const img = new Image();
  img.onload = () => {
    state.logoImage = img;
    markDirty();
  };
  img.src = logoSrc;

  syncStyleControlsFromConfig();
  syncDubAudioUI();
  renderSegmentsList();
  markDirty();
}

function isDubDirection(dir) {
  return dir === 'vi-to-ja' || dir === 'en-to-ja';
}

function isDubActive(cfg) {
  return isDubDirection(cfg?.direction) && cfg?.dubEnabled !== false;
}

function syncDubAudioUI() {
  const cfg = { ...DEFAULT_CONFIG, ...(state.project?.config || {}) };
  const isDubMode = isDubDirection(cfg.direction);
  const dubEnabled = cfg.dubEnabled !== false;
  el.dubPanel.classList.toggle('hidden', !isDubMode);
  el.btnDubOn.classList.toggle('active', dubEnabled);
  el.btnDubOff.classList.toggle('active', !dubEnabled);
  el.dubControlsWrap.classList.toggle('hidden', !dubEnabled);

  if (cfg.direction === 'vi-to-ja') {
    el.btnAnalyzeAI.textContent = dubEnabled
      ? '✨ Tự động nghe tiếng Việt, dịch & lồng tiếng Nhật'
      : '✨ Tự động nghe tiếng Việt & tạo phụ đề Nhật (Giữ nhạc gốc)';
  } else if (cfg.direction === 'en-to-ja') {
    el.btnAnalyzeAI.textContent = dubEnabled
      ? '✨ Tự động nghe tiếng Anh, dịch & lồng tiếng Nhật'
      : '✨ Tự động nghe tiếng Anh & tạo phụ đề Nhật (Giữ nhạc gốc)';
  } else {
    el.btnAnalyzeAI.textContent = '✨ Tự động nghe, gắn Furigana & dịch (Gemini AI)';
  }

  const hasDub = Boolean(state.project?.dubUrl);
  el.btnRegenerateDub.disabled = !(state.project?.segments?.length > 0);

  if (isDubMode && !dubEnabled) {
    el.sourceVideo.volume = 1.0;
    if (!el.dubAudio.paused) el.dubAudio.pause();
    el.dubStatusText.textContent = '🎵 Đang ở chế độ Chỉ phụ đề — giữ nguyên 100% âm thanh / bài hát gốc, không lồng giọng TTS.';
  } else if (isDubMode && hasDub) {
    el.sourceVideo.volume = Math.max(0, Math.min(1, Number(cfg.originalAudioVolume ?? 0.12)));
    el.dubStatusText.textContent = `🔊 Đã sẵn sàng giọng lồng tiếng Nhật (${cfg.dubVoice || 'ja-JP-NanamiNeural'}) — nhấn Play để nghe thử.`;
  } else {
    el.sourceVideo.volume = 1.0;
    if (!el.dubAudio.paused) el.dubAudio.pause();
    el.dubStatusText.textContent = isDubMode
      ? 'Chưa có âm thanh lồng tiếng Nhật. Hãy bấm nút Tự động dịch & lồng tiếng hoặc Tạo lại giọng Nhật.'
      : '';
  }
}

function syncStyleControlsFromConfig() {
  const cfg = { ...DEFAULT_CONFIG, ...(state.project?.config || {}) };
  el.cfgDubVoice.value = cfg.dubVoice || 'ja-JP-NanamiNeural';
  el.cfgDubRate.value = String(cfg.dubRate || 1);
  el.cfgOrigVol.value = String(cfg.originalAudioVolume ?? 0.12);
  el.cfgBrandName.value = cfg.brandName ?? '';
  el.cfgBrandSub.value = cfg.brandSub ?? '';
  el.cfgPlaybackRate.value = String(cfg.playbackRate || 1);
  el.cfgShowFurigana.checked = Boolean(cfg.showFurigana);
  el.cfgShowRomaji.checked = Boolean(cfg.showRomaji);
  el.cfgShowVietnamese.checked = Boolean(cfg.showVietnamese);
  el.cfgShowProgressBar.checked = Boolean(cfg.showProgressBar);
  el.cfgShowHeader.checked = Boolean(cfg.showHeader);
  el.cfgShowCounterBadge.checked = Boolean(cfg.showCounterBadge);

  el.cfgJpFontSize.value = cfg.jpFontSize;
  el.valJpSize.textContent = cfg.jpFontSize;
  el.cfgViFontSize.value = cfg.viFontSize;
  el.valViSize.textContent = cfg.viFontSize;
  el.cfgRomajiFontSize.value = cfg.romajiFontSize;
  el.valRomajiSize.textContent = cfg.romajiFontSize;
  el.cfgYOffset.value = cfg.subtitleYOffset || 0;
  el.valYOffset.textContent = cfg.subtitleYOffset || 0;

  document.querySelectorAll('.pill-group[data-config]').forEach((group) => {
    const key = group.dataset.config;
    group.querySelectorAll('.pill').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.value === cfg[key]);
    });
  });
}

function updateConfig(patch) {
  if (!state.project) return;
  state.project.config = { ...state.project.config, ...patch };
  syncDubAudioUI();
  scheduleSave();
}

async function handleVideoUpload(file) {
  if (!file) return;
  const form = new FormData();
  form.append('video', file);

  el.emptyDropZone.querySelector('h3').textContent = 'Đang tải video lên...';
  try {
    const res = await fetch('/api/upload', { method: 'POST', body: form });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Tải video thất bại');
    loadProjectIntoUI(data);
  } catch (err) {
    el.analyzeProgressText.textContent = `Lỗi: ${err.message}`;
    alert(err.message);
  } finally {
    el.emptyDropZone.querySelector('h3').textContent = 'Kéo thả video tiếng Nhật vào đây';
  }
}

async function pollJob(jobId, onUpdate) {
  let networkFailures = 0;
  while (true) {
    let res;
    try {
      res = await fetch(`/api/jobs/${jobId}`);
    } catch {
      networkFailures++;
      if (networkFailures >= 5) {
        throw new Error('Mất kết nối tới server local (localhost:3456). Hãy kiểm tra cửa sổ terminal chạy npm start.');
      }
      await new Promise((r) => setTimeout(r, 900));
      continue;
    }

    if (res.status === 404) {
      throw new Error('Server đã khởi động lại hoặc tác vụ không còn tồn tại. Vui lòng thử bấm lại.');
    }
    const job = await res.json();
    networkFailures = 0;
    onUpdate(job);
    if (job.status === 'completed') return job;
    if (job.status === 'failed') throw new Error(job.error || 'Tác vụ thất bại');

    await new Promise((r) => setTimeout(r, 900));
  }
}

function buildEvenTokensFromText(jpText, furigana, romaji, start, end) {
  const parts = jpText.trim().split(/(\s+)/).filter((p) => p.trim().length > 0);
  const rawTokens = parts.length > 1 ? parts : Array.from(jpText.trim());
  if (rawTokens.length === 0) return [];
  const dur = Math.max(0.2, end - start);
  const step = dur / rawTokens.length;
  return rawTokens.map((surf, idx) => ({
    surface: surf,
    furigana: parts.length === 1 && idx === 0 ? furigana : '',
    romaji: parts.length === 1 && idx === 0 ? romaji : '',
    start: Number((start + idx * step).toFixed(3)),
    end: Number((start + (idx + 1) * step).toFixed(3)),
  }));
}

function redistributeTokenTimes(seg) {
  if (!seg.tokens || seg.tokens.length === 0) return;
  const weights = seg.tokens.map((t) => Math.max(1, (t.surface || '').length));
  const totalW = weights.reduce((a, b) => a + b, 0);
  const dur = Math.max(0.2, seg.end - seg.start);
  let cursor = seg.start;
  seg.tokens.forEach((tok, idx) => {
    const slice = (weights[idx] / totalW) * dur;
    tok.start = Number(cursor.toFixed(3));
    cursor += slice;
    tok.end = Number((idx === seg.tokens.length - 1 ? seg.end : cursor).toFixed(3));
  });
}

function renderSegmentsList() {
  const segments = state.project?.segments || [];
  if (segments.length === 0) {
    el.segmentsList.innerHTML = `<div class="empty-segments">Chưa có phụ đề nào. Hãy bấm <strong>✨ Tự động nghe, gắn Furigana &amp; dịch</strong> hoặc bấm <strong>+ Thêm câu</strong> để tự nhập.</div>`;
    return;
  }

  el.segmentsList.innerHTML = '';
  segments.forEach((seg, idx) => {
    const card = document.createElement('div');
    card.className = 'seg-card';
    card.dataset.index = String(idx);

    const top = document.createElement('div');
    top.className = 'seg-top';

    const idxBtn = document.createElement('span');
    idxBtn.className = 'seg-index';
    idxBtn.textContent = `#${String(idx + 1).padStart(2, '0')} · Nhảy tới`;
    idxBtn.onclick = () => {
      el.sourceVideo.currentTime = seg.start;
      el.sourceVideo.play().catch(() => {});
    };

    const timeRow = document.createElement('div');
    timeRow.className = 'seg-times';

    const startInp = document.createElement('input');
    startInp.type = 'number';
    startInp.step = '0.1';
    startInp.className = 'time-input';
    startInp.value = seg.start;
    startInp.onchange = () => {
      seg.start = Math.max(0, Number(startInp.value) || 0);
      redistributeTokenTimes(seg);
      scheduleSave();
      renderSegmentsList();
    };

    const endInp = document.createElement('input');
    endInp.type = 'number';
    endInp.step = '0.1';
    endInp.className = 'time-input';
    endInp.value = seg.end;
    endInp.onchange = () => {
      seg.end = Math.max(seg.start + 0.2, Number(endInp.value) || seg.start + 1);
      redistributeTokenTimes(seg);
      scheduleSave();
      renderSegmentsList();
    };

    const setNowBtn = document.createElement('button');
    setNowBtn.className = 'mini-btn';
    setNowBtn.textContent = 'Đặt Start=Hiện tại';
    setNowBtn.onclick = () => {
      const now = Number(el.sourceVideo.currentTime.toFixed(2));
      const dur = Math.max(0.5, seg.end - seg.start);
      seg.start = now;
      seg.end = Number((now + dur).toFixed(2));
      redistributeTokenTimes(seg);
      scheduleSave();
      renderSegmentsList();
    };

    const delBtn = document.createElement('button');
    delBtn.className = 'mini-btn danger';
    delBtn.textContent = 'Xóa';
    delBtn.onclick = () => {
      state.project.segments.splice(idx, 1);
      scheduleSave();
      syncDubAudioUI();
      renderSegmentsList();
    };

    timeRow.append('Bắt đầu:', startInp, '→ Kết thúc:', endInp, setNowBtn, delBtn);
    top.append(idxBtn, timeRow);

    const fields = document.createElement('div');
    fields.className = 'seg-fields';

    const mkField = (label, val, onChange) => {
      const wrap = document.createElement('div');
      wrap.className = 'field-wrap';
      const lbl = document.createElement('label');
      lbl.textContent = label;
      const inp = document.createElement('input');
      inp.className = 'input-field';
      inp.value = val || '';
      inp.oninput = () => onChange(inp.value);
      wrap.append(lbl, inp);
      return wrap;
    };

    fields.append(
      mkField('Tiếng Nhật (Kanji/Kana)', seg.jp, (v) => {
        seg.jp = v;
        scheduleSave();
      }),
      mkField('Dịch tiếng Việt', seg.vi, (v) => {
        seg.vi = v;
        scheduleSave();
      }),
      mkField('Furigana cả câu (Hiragana)', seg.furigana, (v) => {
        seg.furigana = v;
        scheduleSave();
      }),
      mkField('Romaji', seg.romaji, (v) => {
        seg.romaji = v;
        scheduleSave();
      })
    );
    if (seg.source_text && seg.source_text !== seg.vi) {
      fields.append(
        mkField('Thoại gốc (English)', seg.source_text, (v) => {
          seg.source_text = v;
          scheduleSave();
        })
      );
    }

    const tokensBar = document.createElement('div');
    tokensBar.className = 'tokens-bar';

    (seg.tokens || []).forEach((tok) => {
      const chip = document.createElement('div');
      chip.className = 'token-chip';

      const furiInp = document.createElement('input');
      furiInp.className = 'tok-furi';
      furiInp.placeholder = 'furigana';
      furiInp.value = tok.furigana || '';
      furiInp.oninput = () => {
        tok.furigana = furiInp.value;
        scheduleSave();
      };

      const surfInp = document.createElement('input');
      surfInp.value = tok.surface || '';
      surfInp.oninput = () => {
        tok.surface = surfInp.value;
        scheduleSave();
      };

      const timeSpan = document.createElement('span');
      timeSpan.className = 'tok-time';
      timeSpan.textContent = `${tok.start.toFixed(1)}s-${tok.end.toFixed(1)}s`;

      chip.append(furiInp, surfInp, timeSpan);
      tokensBar.appendChild(chip);
    });

    const retokenBtn = document.createElement('button');
    retokenBtn.className = 'mini-btn';
    retokenBtn.textContent = '↻ Chia lại thời gian từ';
    retokenBtn.onclick = () => {
      if (!seg.tokens || seg.tokens.length === 0) {
        seg.tokens = buildEvenTokensFromText(seg.jp, seg.furigana, seg.romaji, seg.start, seg.end);
      } else {
        redistributeTokenTimes(seg);
      }
      scheduleSave();
      renderSegmentsList();
    };
    tokensBar.appendChild(retokenBtn);

    card.append(top, fields, tokensBar);
    el.segmentsList.appendChild(card);
  });
  state.lastActiveSegIndex = -1;
}

// Smart render loop: skips idle 1080x1920 redraws when paused and updates only the 2 toggled segment cards
function renderFrameLoop() {
  const project = state.project;
  const isPlaying = !el.sourceVideo.paused && !el.sourceVideo.ended;

  if (isPlaying || state.dirty) {
    state.dirty = false;
    const cfg = project?.config || DEFAULT_CONFIG;
    const now = el.sourceVideo.currentTime || 0;

    drawBackground(ctx, cfg);
    if (project) {
      drawVideoFrame(ctx, el.sourceVideo, cfg);
      drawOverlayFrame(ctx, project, now, { logoImage: state.logoImage || state.defaultLogoImage });
    }

    if (state.showSafeZone) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 80, 80, 0.75)';
      ctx.lineWidth = 3;
      ctx.setLineDash([12, 8]);
      ctx.strokeRect(20, 150, CANVAS_WIDTH - 40, CANVAS_HEIGHT - 490);
      ctx.fillStyle = 'rgba(255, 60, 60, 0.16)';
      ctx.fillRect(CANVAS_WIDTH - 145, 900, 135, 760);
      ctx.fillRect(0, CANVAS_HEIGHT - 330, CANVAS_WIDTH, 330);
      ctx.restore();
    }

    // O(1) active card toggle (only touches DOM when active segment actually changes)
    if (project?.segments?.length) {
      const { activeIndex } = findSegmentAtTime(project.segments, now);
      if (activeIndex !== state.lastActiveSegIndex) {
        if (state.lastActiveSegIndex >= 0) {
          const prev = el.segmentsList.querySelector(`.seg-card[data-index="${state.lastActiveSegIndex}"]`);
          prev?.classList.remove('active');
        }
        if (activeIndex >= 0) {
          const next = el.segmentsList.querySelector(`.seg-card[data-index="${activeIndex}"]`);
          next?.classList.add('active');
        }
        state.lastActiveSegIndex = activeIndex;
      }
    }
  }

  requestAnimationFrame(renderFrameLoop);
}

// Event Wiring
el.videoInput.onchange = (e) => handleVideoUpload(e.target.files?.[0]);
el.videoInputCenter.onchange = (e) => handleVideoUpload(e.target.files?.[0]);

['dragenter', 'dragover'].forEach((evt) => {
  el.phoneFrame.addEventListener(evt, (e) => {
    e.preventDefault();
    el.emptyDropZone.classList.add('dragover');
  });
});
['dragleave', 'drop'].forEach((evt) => {
  el.phoneFrame.addEventListener(evt, (e) => {
    e.preventDefault();
    el.emptyDropZone.classList.remove('dragover');
  });
});
el.phoneFrame.addEventListener('drop', (e) => {
  const file = e.dataTransfer?.files?.[0];
  if (file) handleVideoUpload(file);
});

el.sourceVideo.addEventListener('loadedmetadata', () => {
  const dur = el.sourceVideo.duration || 0;
  el.scrubber.max = String(dur);
  el.timeDisplay.textContent = `00:00 / ${formatClock(dur)}`;
  markDirty();
});
el.sourceVideo.addEventListener('loadeddata', markDirty);

el.sourceVideo.addEventListener('timeupdate', () => {
  const now = el.sourceVideo.currentTime || 0;
  const dur = el.sourceVideo.duration || 0;
  el.scrubber.value = String(now);
  el.timeDisplay.textContent = `${formatClock(now)} / ${formatClock(dur)}`;
});

el.sourceVideo.addEventListener('play', () => {
  el.btnPlayPause.textContent = '⏸';
  if (isDubActive(state.project?.config) && state.project?.dubUrl) {
    el.dubAudio.currentTime = el.sourceVideo.currentTime || 0;
    el.dubAudio.playbackRate = el.sourceVideo.playbackRate || 1;
    el.dubAudio.play().catch(() => {});
  }
});
el.sourceVideo.addEventListener('pause', () => {
  el.btnPlayPause.textContent = '▶';
  if (!el.dubAudio.paused) el.dubAudio.pause();
});
el.sourceVideo.addEventListener('seeked', () => {
  if (isDubActive(state.project?.config) && state.project?.dubUrl) {
    el.dubAudio.currentTime = el.sourceVideo.currentTime || 0;
  }
  markDirty();
});

el.btnPlayPause.onclick = () => {
  if (el.sourceVideo.paused) el.sourceVideo.play();
  else el.sourceVideo.pause();
};

el.scrubber.oninput = () => {
  el.sourceVideo.currentTime = Number(el.scrubber.value);
};

el.previewSpeed.onchange = () => {
  const r = Number(el.previewSpeed.value);
  el.sourceVideo.playbackRate = r;
  el.dubAudio.playbackRate = r;
};

el.btnDubOn.onclick = () => updateConfig({ dubEnabled: true });
el.btnDubOff.onclick = () => updateConfig({ dubEnabled: false });
el.cfgDubVoice.onchange = () => updateConfig({ dubVoice: el.cfgDubVoice.value });
el.cfgDubRate.onchange = () => updateConfig({ dubRate: Number(el.cfgDubRate.value) });
el.cfgOrigVol.onchange = () => updateConfig({ originalAudioVolume: Number(el.cfgOrigVol.value) });

el.chkSafeZone.onchange = () => {
  state.showSafeZone = el.chkSafeZone.checked;
  markDirty();
};

// Tabs
document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach((c) => c.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
  };
});

// Pill style groups (only bind groups with data-config so #dubEnabledGroup keeps its dedicated handlers)
document.querySelectorAll('.pill-group[data-config]').forEach((group) => {
  const key = group.dataset.config;
  group.querySelectorAll('.pill').forEach((pill) => {
    pill.onclick = () => {
      group.querySelectorAll('.pill').forEach((p) => p.classList.remove('active'));
      pill.classList.add('active');
      updateConfig({ [key]: pill.dataset.value });
    };
  });
});

// Style inputs (brand name/sub & logo are fixed in FIXED_BRAND)
el.cfgPlaybackRate.onchange = () => updateConfig({ playbackRate: Number(el.cfgPlaybackRate.value) });
el.cfgShowFurigana.onchange = () => updateConfig({ showFurigana: el.cfgShowFurigana.checked });
el.cfgShowRomaji.onchange = () => updateConfig({ showRomaji: el.cfgShowRomaji.checked });
el.cfgShowVietnamese.onchange = () => updateConfig({ showVietnamese: el.cfgShowVietnamese.checked });
el.cfgShowProgressBar.onchange = () => updateConfig({ showProgressBar: el.cfgShowProgressBar.checked });
el.cfgShowHeader.onchange = () => updateConfig({ showHeader: el.cfgShowHeader.checked });
el.cfgShowCounterBadge.onchange = () => updateConfig({ showCounterBadge: el.cfgShowCounterBadge.checked });

el.cfgJpFontSize.oninput = () => {
  const v = Number(el.cfgJpFontSize.value);
  el.valJpSize.textContent = v;
  updateConfig({ jpFontSize: v });
};
el.cfgViFontSize.oninput = () => {
  const v = Number(el.cfgViFontSize.value);
  el.valViSize.textContent = v;
  updateConfig({ viFontSize: v });
};
el.cfgRomajiFontSize.oninput = () => {
  const v = Number(el.cfgRomajiFontSize.value);
  el.valRomajiSize.textContent = v;
  updateConfig({ romajiFontSize: v });
};
el.cfgYOffset.oninput = () => {
  const v = Number(el.cfgYOffset.value);
  el.valYOffset.textContent = v;
  updateConfig({ subtitleYOffset: v });
};

async function runJobWithProgress({
  button,
  wrapEl,
  barEl,
  textEl,
  url,
  body,
  initialMessage,
  onSuccess,
}) {
  button.disabled = true;
  wrapEl.classList.remove('hidden');
  barEl.style.width = '8%';
  textEl.textContent = initialMessage;

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi khởi tạo tác vụ');

    const startedAt = Date.now();
    const job = await pollJob(data.jobId, (j) => {
      const elapsed = Math.floor((Date.now() - startedAt) / 1000);
      barEl.style.width = `${j.progress}%`;
      textEl.textContent = `${j.message || 'Đang xử lý...'} (${elapsed}s)`;
    });
    await onSuccess(job);
  } catch (err) {
    textEl.textContent = `Lỗi: ${err.message}`;
    alert(err.message);
  } finally {
    button.disabled = false;
  }
}

// AI Analyze
el.btnAnalyzeAI.onclick = async () => {
  if (!state.project) return;
  if (!state.hasApiKey) {
    el.apiKeyModal.classList.remove('hidden');
    return;
  }
  await runJobWithProgress({
    button: el.btnAnalyzeAI,
    wrapEl: el.analyzeProgressWrap,
    barEl: el.analyzeProgressBar,
    textEl: el.analyzeProgressText,
    url: `/api/projects/${state.project.id}/analyze`,
    body: {
      direction: state.project.config?.direction || 'ja-to-vi',
      dubEnabled: state.project.config?.dubEnabled !== false,
      dubVoice: state.project.config?.dubVoice || 'ja-JP-NanamiNeural',
      dubRate: Number(state.project.config?.dubRate || 1.0),
    },
    initialMessage: 'Đang gửi yêu cầu phân tích lên Gemini...',
    onSuccess: (job) => {
      if (job.result) {
        state.project = job.result;
        if (job.result.dubUrl) {
          el.dubAudio.src = job.result.dubUrl;
          el.dubAudio.load();
        }
        syncDubAudioUI();
        renderSegmentsList();
        markDirty();
      }
    },
  });
};

el.btnRegenerateDub.onclick = async () => {
  if (!state.project || !state.project.segments?.length) return;
  await runJobWithProgress({
    button: el.btnRegenerateDub,
    wrapEl: el.analyzeProgressWrap,
    barEl: el.analyzeProgressBar,
    textEl: el.analyzeProgressText,
    url: `/api/projects/${state.project.id}/dub`,
    body: {
      config: state.project.config,
      segments: state.project.segments,
    },
    initialMessage: 'Đang tạo giọng lồng tiếng Nhật...',
    onSuccess: (job) => {
      if (job.result) {
        state.project = job.result;
        if (job.result.dubUrl) {
          el.dubAudio.src = job.result.dubUrl;
          el.dubAudio.load();
        }
        syncDubAudioUI();
        renderSegmentsList();
        markDirty();
      }
    },
  });
};

// Export MP4
el.btnExport.onclick = async () => {
  if (!state.project) return;
  el.downloadLink.classList.add('hidden');
  await runJobWithProgress({
    button: el.btnExport,
    wrapEl: el.exportProgressWrap,
    barEl: el.exportProgressBar,
    textEl: el.exportProgressText,
    url: `/api/projects/${state.project.id}/export`,
    body: {
      config: state.project.config,
      segments: state.project.segments,
    },
    initialMessage: 'Đang khởi tạo tiến trình xuất video...',
    onSuccess: () => {
      el.downloadLink.href = `/api/projects/${state.project.id}/download`;
      el.downloadLink.classList.remove('hidden');
    },
  });
};

// Manual add / SRT / JSON
el.btnAddSegment.onclick = () => {
  if (!state.project) return;
  const lastEnd = state.project.segments.length
    ? state.project.segments[state.project.segments.length - 1].end
    : Number(el.sourceVideo.currentTime.toFixed(2)) || 0;
  const start = Number(lastEnd.toFixed(2));
  const end = Number((start + 2.5).toFixed(2));
  state.project.segments.push({
    id: `seg-${Date.now()}`,
    start,
    end,
    jp: '日本語の字幕',
    furigana: 'にほんごのじまく',
    romaji: 'nihongo no jimaku',
    vi: 'Phụ đề tiếng Nhật',
    tokens: [
      { surface: '日本語', furigana: 'にほんご', romaji: 'nihongo', start, end: start + 1 },
      { surface: 'の', furigana: '', romaji: 'no', start: start + 1, end: start + 1.4 },
      { surface: '字幕', furigana: 'じまく', romaji: 'jimaku', start: start + 1.4, end },
    ],
  });
  scheduleSave();
  syncDubAudioUI();
  renderSegmentsList();
};

el.btnDownloadSrt.onclick = () => {
  if (!state.project) return;
  window.location.href = `/api/projects/${state.project.id}/srt`;
};

el.btnExportJson.onclick = () => {
  if (!state.project) return;
  const blob = new Blob([JSON.stringify(state.project.segments, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `subtitles_${state.project.id}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

el.importJsonInput.onchange = async (e) => {
  const file = e.target.files?.[0];
  if (!file || !state.project) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (!Array.isArray(parsed)) throw new Error('File JSON phải là mảng segments.');
    state.project.segments = parsed;
    scheduleSave();
    syncDubAudioUI();
    renderSegmentsList();
  } catch (err) {
    alert(err.message);
  } finally {
    e.target.value = '';
  }
};

// API Key Modal
el.btnApiKey.onclick = () => el.apiKeyModal.classList.remove('hidden');
el.btnCloseModal.onclick = () => el.apiKeyModal.classList.add('hidden');
el.btnSaveApiKey.onclick = async () => {
  const key = el.apiKeyInput.value.trim();
  if (!key) return alert('Vui lòng nhập API Key.');
  const res = await fetch('/api/config/key', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ apiKey: key }),
  });
  if (res.ok) {
    el.apiKeyInput.value = '';
    el.apiKeyModal.classList.add('hidden');
    refreshApiStatus();
  } else {
    const err = await res.json();
    alert(err.error || 'Lưu thất bại');
  }
};

// Boot
async function init() {
  const defaultImg = new Image();
  defaultImg.onload = () => {
    state.defaultLogoImage = defaultImg;
    markDirty();
  };
  defaultImg.src = FIXED_BRAND.logoUrl;

  await refreshApiStatus();
  const lastId = localStorage.getItem('lastProjectId');
  if (lastId) {
    try {
      const res = await fetch(`/api/projects/${lastId}`);
      if (res.ok) {
        loadProjectIntoUI(await res.json());
      }
    } catch {
      // ignore missing previous project
    }
  }
  requestAnimationFrame(renderFrameLoop);
}

init();
