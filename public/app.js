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
};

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
  chkSafeZone: document.getElementById('chkSafeZone'),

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

  logoInput: document.getElementById('logoInput'),
  btnClearLogo: document.getElementById('btnClearLogo'),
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

  const logoSrc = FIXED_BRAND.logoUrl;
  const img = new Image();
  img.onload = () => {
    state.logoImage = img;
  };
  img.src = logoSrc;

  syncStyleControlsFromConfig();
  renderSegmentsList();
}

function syncStyleControlsFromConfig() {
  const cfg = { ...DEFAULT_CONFIG, ...(state.project?.config || {}) };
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

  document.querySelectorAll('.pill-group').forEach((group) => {
    const key = group.dataset.config;
    group.querySelectorAll('.pill').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.value === cfg[key]);
    });
  });
}

function updateConfig(patch) {
  if (!state.project) return;
  state.project.config = { ...state.project.config, ...patch };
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
    alert(err.message);
  } finally {
    el.emptyDropZone.querySelector('h3').textContent = 'Kéo thả video tiếng Nhật vào đây';
  }
}

async function pollJob(jobId, onUpdate) {
  let networkFailures = 0;
  while (true) {
    try {
      const res = await fetch(`/api/jobs/${jobId}`);
      if (res.status === 404) {
        throw new Error('Server đã khởi động lại hoặc tác vụ không còn tồn tại. Vui lòng thử bấm lại.');
      }
      const job = await res.json();
      networkFailures = 0;
      onUpdate(job);
      if (job.status === 'completed') return job;
      if (job.status === 'failed') throw new Error(job.error || 'Tác vụ thất bại');
    } catch (err) {
      if (err.message?.includes('Server đã khởi động lại') || err.message?.includes('thất bại') || networkFailures >= 5) {
        throw new Error(
          err.message === 'Failed to fetch'
            ? 'Mất kết nối tới server local (localhost:3456). Hãy kiểm tra cửa sổ terminal chạy npm start.'
            : err.message
        );
      }
      networkFailures++;
    }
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
}

// Draw loop at 60fps
function renderFrameLoop() {
  const project = state.project;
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
    // Top unsafe
    ctx.strokeRect(20, 150, CANVAS_WIDTH - 40, CANVAS_HEIGHT - 490);
    // Right TikTok buttons
    ctx.fillStyle = 'rgba(255, 60, 60, 0.16)';
    ctx.fillRect(CANVAS_WIDTH - 145, 900, 135, 760);
    // Bottom caption zone
    ctx.fillRect(0, CANVAS_HEIGHT - 330, CANVAS_WIDTH, 330);
    ctx.restore();
  }

  // Highlight active card in editor
  if (project?.segments?.length) {
    const { activeIndex } = findSegmentAtTime(project.segments, now);
    document.querySelectorAll('.seg-card').forEach((card, i) => {
      card.classList.toggle('active', i === activeIndex);
    });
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
});

el.sourceVideo.addEventListener('timeupdate', () => {
  const now = el.sourceVideo.currentTime || 0;
  const dur = el.sourceVideo.duration || 0;
  el.scrubber.value = String(now);
  el.timeDisplay.textContent = `${formatClock(now)} / ${formatClock(dur)}`;
});

el.sourceVideo.addEventListener('play', () => {
  el.btnPlayPause.textContent = '⏸';
});
el.sourceVideo.addEventListener('pause', () => {
  el.btnPlayPause.textContent = '▶';
});

el.btnPlayPause.onclick = () => {
  if (el.sourceVideo.paused) el.sourceVideo.play();
  else el.sourceVideo.pause();
};

el.scrubber.oninput = () => {
  el.sourceVideo.currentTime = Number(el.scrubber.value);
};

el.previewSpeed.onchange = () => {
  el.sourceVideo.playbackRate = Number(el.previewSpeed.value);
};

el.chkSafeZone.onchange = () => {
  state.showSafeZone = el.chkSafeZone.checked;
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

// Pill style groups
document.querySelectorAll('.pill-group').forEach((group) => {
  const key = group.dataset.config;
  group.querySelectorAll('.pill').forEach((pill) => {
    pill.onclick = () => {
      group.querySelectorAll('.pill').forEach((p) => p.classList.remove('active'));
      pill.classList.add('active');
      updateConfig({ [key]: pill.dataset.value });
    };
  });
});

// Style inputs
el.cfgBrandName.oninput = () => updateConfig({ brandName: el.cfgBrandName.value });
el.cfgBrandSub.oninput = () => updateConfig({ brandSub: el.cfgBrandSub.value });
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

el.logoInput.onchange = async (e) => {
  const file = e.target.files?.[0];
  if (!file || !state.project) return;
  const form = new FormData();
  form.append('logo', file);
  const res = await fetch(`/api/projects/${state.project.id}/logo`, { method: 'POST', body: form });
  const data = await res.json();
  if (res.ok && data.logoUrl) {
    state.project.logoUrl = data.logoUrl;
    const img = new Image();
    img.onload = () => { state.logoImage = img; };
    img.src = data.logoUrl;
  }
};

el.btnClearLogo.onclick = async () => {
  if (!state.project) return;
  await fetch(`/api/projects/${state.project.id}/logo`, { method: 'DELETE' });
  state.project.logoUrl = null;
  state.logoImage = null;
};

// AI Analyze
el.btnAnalyzeAI.onclick = async () => {
  if (!state.project) return;
  if (!state.hasApiKey) {
    el.apiKeyModal.classList.remove('hidden');
    return;
  }

  el.btnAnalyzeAI.disabled = true;
  el.analyzeProgressWrap.classList.remove('hidden');
  el.analyzeProgressBar.style.width = '10%';
  el.analyzeProgressText.textContent = 'Đang gửi yêu cầu phân tích lên Gemini...';

  try {
    const res = await fetch(`/api/projects/${state.project.id}/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi khởi tạo phân tích');

    const job = await pollJob(data.jobId, (j) => {
      el.analyzeProgressBar.style.width = `${j.progress}%`;
      el.analyzeProgressText.textContent = j.message || 'Đang xử lý...';
    });

    if (job.result) {
      state.project = job.result;
      renderSegmentsList();
    }
  } catch (err) {
    alert(err.message);
  } finally {
    el.btnAnalyzeAI.disabled = false;
  }
};

// Export MP4
el.btnExport.onclick = async () => {
  if (!state.project) return;
  el.btnExport.disabled = true;
  el.downloadLink.classList.add('hidden');
  el.exportProgressWrap.classList.remove('hidden');
  el.exportProgressBar.style.width = '5%';
  el.exportProgressText.textContent = 'Đang khởi tạo tiến trình xuất video...';

  try {
    const res = await fetch(`/api/projects/${state.project.id}/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        config: state.project.config,
        segments: state.project.segments,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi xuất video');

    await pollJob(data.jobId, (j) => {
      el.exportProgressBar.style.width = `${j.progress}%`;
      el.exportProgressText.textContent = j.message || 'Đang render...';
    });

    el.downloadLink.href = `/api/projects/${state.project.id}/download`;
    el.downloadLink.classList.remove('hidden');
  } catch (err) {
    alert(err.message);
  } finally {
    el.btnExport.disabled = false;
  }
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
  renderSegmentsList();
};

el.btnDownloadSrt.onclick = () => {
  if (!state.project) return;
  window.location.href = `/api/projects/${state.project.id}/srt`;
};

el.btnExportJson.onclick = () => {
  if (!state.project) return;
  const blob = new Blob([JSON.stringify(state.project.segments, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `subtitles_${state.project.id}.json`;
  a.click();
};

el.importJsonInput.onchange = async (e) => {
  const file = e.target.files?.[0];
  if (!file || !state.project) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (!Array.isArray(parsed)) throw new Error('File JSON phải là mảng segments.');
    state.project.segments = parsed;
    scheduleSave();
    renderSegmentsList();
  } catch (err) {
    alert(err.message);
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
