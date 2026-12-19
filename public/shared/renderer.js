/**
 * Shared 1080x1920 TikTok Canvas 2D renderer.
 * Used identically by both the browser live preview and the Node.js FFmpeg MP4 exporter.
 */

export const CANVAS_WIDTH = 1080;
export const CANVAS_HEIGHT = 1920;

export const THEMES = {
  cream: {
    name: 'Kem ấm (IPPO Style)',
    bgTop: '#FDF8EE',
    bgMid: '#F8EFE0',
    bgBottom: '#EFE0C8',
    cardBg: 'rgba(255, 252, 246, 0.96)',
    cardBorder: 'rgba(176, 138, 98, 0.24)',
    cardShadow: 'rgba(92, 58, 28, 0.10)',
    badgeBg: 'rgba(219, 198, 170, 0.45)',
    badgeText: '#6F5844',
    textMain: '#281A10',
    textMuted: '#786352',
    furigana: '#7D6049',
    furiganaActive: '#A63814',
    accent: '#A63814',
    accentSoft: '#FCE4CA',
    accentBorder: 'rgba(196, 84, 34, 0.35)',
    romaji: '#856B55',
    viText: '#23160D',
    trackBg: '#E6DDD0',
    trackFill: '#9F3917',
    nextCardBg: 'rgba(255, 250, 242, 0.72)',
  },
  dark: {
    name: 'Tối hiện đại (TikTok Dark)',
    bgTop: '#151218',
    bgMid: '#1C1722',
    bgBottom: '#110E14',
    cardBg: 'rgba(26, 22, 32, 0.88)',
    cardBorder: 'rgba(255, 255, 255, 0.14)',
    cardShadow: 'rgba(0, 0, 0, 0.45)',
    badgeBg: 'rgba(255, 255, 255, 0.14)',
    badgeText: '#F1E9DC',
    textMain: '#FAF6F0',
    textMuted: '#B3A7B8',
    furigana: '#C7B8CC',
    furiganaActive: '#FFB347',
    accent: '#FF9E3D',
    accentSoft: 'rgba(255, 158, 61, 0.22)',
    accentBorder: 'rgba(255, 158, 61, 0.5)',
    romaji: '#D1C4D6',
    viText: '#FFFFFF',
    trackBg: 'rgba(255, 255, 255, 0.14)',
    trackFill: '#FF9E3D',
    nextCardBg: 'rgba(26, 22, 32, 0.56)',
  },
  sakura: {
    name: 'Hồng phấn nhẹ (Sakura)',
    bgTop: '#FFF7F8',
    bgMid: '#FCECEF',
    bgBottom: '#F7DCE2',
    cardBg: 'rgba(255, 252, 253, 0.95)',
    cardBorder: 'rgba(214, 134, 152, 0.28)',
    cardShadow: 'rgba(140, 56, 78, 0.10)',
    badgeBg: 'rgba(235, 192, 202, 0.5)',
    badgeText: '#7E4150',
    textMain: '#32161E',
    textMuted: '#8B626D',
    furigana: '#965A69',
    furiganaActive: '#C92A54',
    accent: '#C92A54',
    accentSoft: '#FFE0E8',
    accentBorder: 'rgba(201, 42, 84, 0.35)',
    romaji: '#94616E',
    viText: '#2A1118',
    trackBg: '#F0DCE1',
    trackFill: '#C92A54',
    nextCardBg: 'rgba(255, 248, 250, 0.75)',
  },
};

export const FIXED_BRAND = {
  brandName: 'IppoNihongoShadowing',
  brandSub: 'ShadowingJapanese',
  logoUrl: '/assets/ippo-logo.jpg',
};

export const DEFAULT_CONFIG = {
  direction: 'ja-to-vi', // 'ja-to-vi' | 'vi-to-ja' | 'en-to-ja'
  dubEnabled: true, // true = synthesize JP TTS dub; false = subtitle-only (keep original audio/music)
  dubVoice: 'ja-JP-NanamiNeural',
  dubRate: 1.0,
  originalAudioVolume: 0.12, // 0..1 background mix when dubbing
  theme: 'cream',
  layout: 'framed', // 'framed' | 'fullscreen' | 'split'
  highlightStyle: 'karaoke-pill', // 'karaoke-pill' | 'karaoke-fill' | 'shadow-reading'
  videoFit: 'contain', // 'contain' | 'cover'
  brandName: FIXED_BRAND.brandName,
  brandSub: FIXED_BRAND.brandSub,
  showHeader: true,
  showCounterBadge: true,
  showProgressBar: true,
  showFurigana: true,
  showRomaji: true,
  showVietnamese: true,
  jpFontSize: 56,
  viFontSize: 40,
  romajiFontSize: 28,
  furiganaScale: 0.42,
  subtitleYOffset: 0,
  fontFamilyJP: '"Yu Gothic", "Noto Sans JP", "Meiryo", sans-serif',
  fontFamilyUI: '"Segoe UI", "Arial", sans-serif',
};

/**
 * Computes the video box rectangle on the 1080x1920 canvas for a given layout.
 * Both FFmpeg export and browser preview use this exact geometry.
 */
export function getVideoRect(layout = 'framed') {
  if (layout === 'fullscreen') {
    return { x: 0, y: 0, w: CANVAS_WIDTH, h: CANVAS_HEIGHT, radius: 0 };
  }
  if (layout === 'split') {
    return { x: 0, y: 210, w: CANVAS_WIDTH, h: 740, radius: 0 };
  }
  // 'framed' (IPPO cream card style)
  return { x: 64, y: 235, w: 952, h: 660, radius: 36 };
}

/**
 * Checks whether a token contains Kanji characters (to decide if furigana is needed).
 */
export function containsKanji(text = '') {
  return /[\u4E00-\u9FAF\u3400-\u4DBF々ヶ]/.test(text);
}

/**
 * Finds the active segment and optional next segment at timeSec.
 */
export function findSegmentAtTime(segments = [], timeSec = 0) {
  let activeIndex = -1;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (timeSec >= seg.start && timeSec <= seg.end) {
      activeIndex = i;
      break;
    }
  }

  let nextIndex = -1;
  if (activeIndex >= 0 && activeIndex + 1 < segments.length) {
    nextIndex = activeIndex + 1;
  } else if (activeIndex === -1) {
    for (let i = 0; i < segments.length; i++) {
      if (segments[i].start > timeSec) {
        nextIndex = i;
        break;
      }
    }
  }

  return {
    activeIndex,
    activeSegment: activeIndex >= 0 ? segments[activeIndex] : null,
    nextSegment: nextIndex >= 0 ? segments[nextIndex] : null,
  };
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, radius);
  } else {
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }
}

/**
 * Draws a circular logo badge at top-left and optional counter pill badge at top-right.
 */
function drawHeader(ctx, config, theme, activeIndex, totalSegments, logoImage, { skipBrand = false } = {}) {
  if (!config.showHeader && !config.showCounterBadge) return;

  const uiFont = config.fontFamilyUI || DEFAULT_CONFIG.fontFamilyUI;

  if (config.showHeader && !skipBrand) {
    const cx = 128;
    const cy = 128;
    const radius = 62;

    ctx.save();
    ctx.shadowColor = theme.cardShadow;
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 6;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = '#FBF6EE';
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius - 3, 0, Math.PI * 2);
    ctx.clip();

    if (logoImage) {
      ctx.fillStyle = '#FBF6EE';
      ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
      const iw = logoImage.width || logoImage.naturalWidth || 100;
      const ih = logoImage.height || logoImage.naturalHeight || 100;
      const innerDiam = (radius - 4) * 2;
      const scale = Math.min(innerDiam / iw, innerDiam / ih) * 1.14;
      const dw = iw * scale;
      const dh = ih * scale;
      ctx.drawImage(logoImage, cx - dw / 2, cy - dh / 2, dw, dh);
    } else {
      const grad = ctx.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius);
      grad.addColorStop(0, '#FFF5E8');
      grad.addColorStop(1, '#F6DEC3');
      ctx.fillStyle = grad;
      ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);

      ctx.fillStyle = theme.accent;
      ctx.font = `800 32px ${config.fontFamilyJP}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('日', cx, cy - 6);

      ctx.fillStyle = theme.textMain;
      ctx.font = `800 13px ${uiFont}`;
      ctx.fillText('JP SUB', cx, cy + 28);
    }
    ctx.restore();

    // Ring border
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.lineWidth = 3;
    ctx.strokeStyle = theme.cardBorder;
    ctx.stroke();
    ctx.restore();

    // Brand name next to logo
    if (config.brandName) {
      ctx.save();
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = config.layout === 'fullscreen' ? '#FFFFFF' : theme.textMain;
      if (config.layout === 'fullscreen') {
        ctx.shadowColor = 'rgba(0,0,0,0.55)';
        ctx.shadowBlur = 10;
      }
      ctx.font = `700 28px ${uiFont}`;
      ctx.fillText(config.brandName, cx + radius + 20, cy - (config.brandSub ? 14 : 0));

      if (config.brandSub) {
        ctx.font = `600 20px ${uiFont}`;
        ctx.fillStyle = config.layout === 'fullscreen' ? 'rgba(255,255,255,0.82)' : theme.textMuted;
        ctx.fillText(config.brandSub, cx + radius + 20, cy + 16);
      }
      ctx.restore();
    }
  }

  if (config.showCounterBadge && totalSegments > 0) {
    const currentNum = activeIndex >= 0 ? activeIndex + 1 : 0;
    const pad = (n) => String(n).padStart(2, '0');
    const label = `${pad(currentNum)}/${pad(totalSegments)}`;

    ctx.save();
    ctx.font = `700 26px ${uiFont}`;
    const textW = ctx.measureText(label).width;
    const pillW = Math.max(122, textW + 46);
    const pillH = 54;
    const pillX = CANVAS_WIDTH - 64 - pillW;
    const pillY = 101;

    drawRoundedRect(ctx, pillX, pillY, pillW, pillH, pillH / 2);
    ctx.fillStyle = theme.badgeBg;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = theme.cardBorder;
    ctx.stroke();

    ctx.fillStyle = theme.badgeText;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, pillX + pillW / 2, pillY + pillH / 2 + 1);
    ctx.restore();
  }
}

/**
 * Measures and wraps Japanese tokens into balanced centered lines,
 * taking into account both surface width and furigana width above Kanji.
 */
function layoutTokenLines(ctx, tokens, maxLineWidth, cfg) {
  const jpSize = cfg.jpFontSize;
  const furiSize = Math.round(jpSize * cfg.furiganaScale);
  const jpFont = `700 ${jpSize}px ${cfg.fontFamilyJP}`;
  const furiFont = `600 ${furiSize}px ${cfg.fontFamilyJP}`;
  const tokenGap = Math.round(jpSize * 0.14);

  const measured = tokens.map((tok) => {
    const surface = tok.surface || '';
    const furi = cfg.showFurigana && tok.furigana && tok.furigana !== surface && containsKanji(surface)
      ? tok.furigana
      : '';

    ctx.font = jpFont;
    const surfaceW = ctx.measureText(surface).width;

    let furiW = 0;
    if (furi) {
      ctx.font = furiFont;
      furiW = ctx.measureText(furi).width;
    }

    const boxW = Math.max(surfaceW, furiW) + 14;
    return {
      ...tok,
      surface,
      furi,
      surfaceW,
      furiW,
      boxW,
    };
  });

  const lines = [];
  let currentLine = [];
  let currentWidth = 0;

  for (const item of measured) {
    const addW = currentLine.length === 0 ? item.boxW : item.boxW + tokenGap;
    if (currentLine.length > 0 && currentWidth + addW > maxLineWidth) {
      lines.push({ items: currentLine, totalWidth: currentWidth });
      currentLine = [item];
      currentWidth = item.boxW;
    } else {
      currentLine.push(item);
      currentWidth += addW;
    }
  }
  if (currentLine.length > 0) {
    lines.push({ items: currentLine, totalWidth: currentWidth });
  }

  return { lines, jpSize, furiSize, jpFont, furiFont, tokenGap };
}

/**
 * Wraps plain text (Vietnamese / Romaji) into lines inside maxWidth.
 */
function wrapText(ctx, text, maxWidth, font) {
  if (!text) return [];
  ctx.font = font;
  const words = text.trim().split(/\s+/);
  const lines = [];
  let line = '';

  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * Draws the background layer (when drawing standalone preview or non-overlay pass).
 */
export function drawBackground(ctx, config = {}) {
  const cfg = { ...DEFAULT_CONFIG, ...config };
  const theme = THEMES[cfg.theme] || THEMES.cream;

  const grad = ctx.createLinearGradient(0, 0, 0, CANVAS_HEIGHT);
  grad.addColorStop(0, theme.bgTop);
  grad.addColorStop(0.5, theme.bgMid);
  grad.addColorStop(1, theme.bgBottom);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
}

/**
 * Draws the video frame in preview mode (browser) inside the layout video rect.
 */
export function drawVideoFrame(ctx, videoEl, config = {}) {
  if (!videoEl || videoEl.readyState < 2) return;
  const cfg = { ...DEFAULT_CONFIG, ...config };
  const rect = getVideoRect(cfg.layout);

  const vw = videoEl.videoWidth || 1080;
  const vh = videoEl.videoHeight || 1920;

  ctx.save();
  if (rect.radius > 0) {
    drawRoundedRect(ctx, rect.x, rect.y, rect.w, rect.h, rect.radius);
    ctx.clip();
  }

  // Fill black/dark behind video if contain
  ctx.fillStyle = '#120E0B';
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h);

  const scaleContain = Math.min(rect.w / vw, rect.h / vh);
  const scaleCover = Math.max(rect.w / vw, rect.h / vh);

  if (cfg.videoFit === 'contain' && cfg.layout !== 'fullscreen') {
    // Blurred backdrop inside frame
    ctx.save();
    ctx.filter = 'blur(26px) brightness(0.65)';
    const bw = vw * scaleCover;
    const bh = vh * scaleCover;
    ctx.drawImage(videoEl, rect.x + (rect.w - bw) / 2, rect.y + (rect.h - bh) / 2, bw, bh);
    ctx.restore();

    const dw = vw * scaleContain;
    const dh = vh * scaleContain;
    ctx.drawImage(videoEl, rect.x + (rect.w - dw) / 2, rect.y + (rect.h - dh) / 2, dw, dh);
  } else {
    const scale = cfg.videoFit === 'contain' ? scaleContain : scaleCover;
    if (cfg.videoFit === 'contain') {
      ctx.save();
      ctx.filter = 'blur(30px) brightness(0.55)';
      const bw = vw * scaleCover;
      const bh = vh * scaleCover;
      ctx.drawImage(videoEl, rect.x + (rect.w - bw) / 2, rect.y + (rect.h - bh) / 2, bw, bh);
      ctx.restore();
    }
    const dw = vw * scale;
    const dh = vh * scale;
    ctx.drawImage(videoEl, rect.x + (rect.w - dw) / 2, rect.y + (rect.h - dh) / 2, dw, dh);
  }
  ctx.restore();
}

/**
 * Pre-renders the static export backdrop (gradient, rounded video hole cutout, frame border, logo, brand text)
 * so FFmpeg export can blit it in one drawImage() instead of recomputing gradients & shadows every frame.
 */
export function drawStaticExportBackdrop(ctx, config = {}, logoImage = null) {
  const cfg = { ...DEFAULT_CONFIG, ...config };
  const theme = THEMES[cfg.theme] || THEMES.cream;

  if (cfg.layout !== 'fullscreen') {
    drawBackground(ctx, cfg);
    const rect = getVideoRect(cfg.layout);
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    drawRoundedRect(ctx, rect.x, rect.y, rect.w, rect.h, rect.radius);
    ctx.fillStyle = '#000000';
    ctx.fill();
    ctx.restore();
  }

  if (cfg.layout === 'framed') {
    const rect = getVideoRect('framed');
    ctx.save();
    drawRoundedRect(ctx, rect.x, rect.y, rect.w, rect.h, rect.radius);
    ctx.lineWidth = 4;
    ctx.strokeStyle = theme.cardBorder;
    ctx.stroke();
    ctx.restore();
  }

  drawHeader(ctx, { ...cfg, showCounterBadge: false }, theme, -1, 0, logoImage);
}

/**
 * Draws the complete UI overlay (frame border, header, subtitle card with Furigana + Karaoke + Romaji + Vietnamese).
 * Works on a transparent canvas (for FFmpeg overlay) OR directly on top of background+video (in browser preview).
 * Pass assets.skipStaticBackdrop = true when static backdrop/logo was already blitted via drawStaticExportBackdrop.
 */
export function drawOverlayFrame(ctx, project, timeSec, assets = {}) {
  const cfg = { ...DEFAULT_CONFIG, ...(project?.config || {}) };
  const theme = THEMES[cfg.theme] || THEMES.cream;
  const segments = project?.segments || [];
  const { activeIndex, activeSegment, nextSegment } = findSegmentAtTime(segments, timeSec);

  if (!assets.skipStaticBackdrop) {
    if (assets.punchVideoHole && cfg.layout !== 'fullscreen') {
      drawBackground(ctx, cfg);
      const rect = getVideoRect(cfg.layout);
      ctx.save();
      ctx.globalCompositeOperation = 'destination-out';
      drawRoundedRect(ctx, rect.x, rect.y, rect.w, rect.h, rect.radius);
      ctx.fillStyle = '#000000';
      ctx.fill();
      ctx.restore();
    }

    // 1. Frame border for 'framed' layout
    if (cfg.layout === 'framed') {
      const rect = getVideoRect('framed');
      ctx.save();
      drawRoundedRect(ctx, rect.x, rect.y, rect.w, rect.h, rect.radius);
      ctx.lineWidth = 4;
      ctx.strokeStyle = theme.cardBorder;
      ctx.stroke();
      ctx.restore();
    }
  }

  // 2. Top Header (Logo + Counter Badge)
  drawHeader(ctx, cfg, theme, activeIndex, segments.length, assets.logoImage || null, {
    skipBrand: Boolean(assets.skipStaticBackdrop),
  });

  // 3. Subtitle Card
  const cardX = 64;
  const cardW = CANVAS_WIDTH - 128; // 952px (fits safely inside TikTok safe zone)
  const innerPadX = 48;
  const innerW = cardW - innerPadX * 2;
  const baseCardTop =
    (cfg.layout === 'fullscreen' ? 1080 : cfg.layout === 'split' ? 995 : 938) +
    (cfg.subtitleYOffset || 0);

  if (!activeSegment) {
    // Show subtle standby card or next-up preview if before first segment
    if (nextSegment && cfg.highlightStyle === 'shadow-reading') {
      drawNextPreviewCard(ctx, cardX, baseCardTop, cardW, innerW, nextSegment, cfg, theme, 'Sắp tới');
    }
    return;
  }

  // Build tokens fallback if segment has no token breakdown
  const tokens =
    Array.isArray(activeSegment.tokens) && activeSegment.tokens.length > 0
      ? activeSegment.tokens
      : [
          {
            surface: activeSegment.jp || '',
            furigana: activeSegment.furigana || '',
            romaji: activeSegment.romaji || '',
            start: activeSegment.start,
            end: activeSegment.end,
          },
        ];

  const layoutInfo = layoutTokenLines(ctx, tokens, innerW, cfg);
  const furiGap = cfg.showFurigana ? layoutInfo.furiSize + 10 : 0;
  const jpLineHeight = furiGap + layoutInfo.jpSize + 24;
  const jpBlockH = layoutInfo.lines.length * jpLineHeight;

  const romajiText = cfg.showRomaji
    ? activeSegment.romaji || tokens.map((t) => t.romaji).filter(Boolean).join(' ')
    : '';
  const romajiFont = `600 ${cfg.romajiFontSize}px ${cfg.fontFamilyUI}`;
  const romajiLines = romajiText ? wrapText(ctx, romajiText, innerW, romajiFont) : [];
  const romajiLineH = Math.round(cfg.romajiFontSize * 1.35);
  const romajiBlockH = romajiLines.length > 0 ? romajiLines.length * romajiLineH + 16 : 0;

  const viText = cfg.showVietnamese ? activeSegment.vi || '' : '';
  const viFont = `700 ${cfg.viFontSize}px ${cfg.fontFamilyUI}`;
  const viLines = viText ? wrapText(ctx, viText, innerW, viFont) : [];
  const viLineH = Math.round(cfg.viFontSize * 1.32);
  const viBlockH = viLines.length > 0 ? viLines.length * viLineH + 22 : 0;

  const progressH = cfg.showProgressBar ? 28 : 0;
  const padTop = 36;
  const padBottom = 36;
  const cardH = Math.max(
    240,
    padTop + progressH + jpBlockH + romajiBlockH + viBlockH + padBottom
  );

  // Clamp card inside TikTok safe vertical area (max bottom y = 1660)
  const cardY = Math.min(baseCardTop, 1650 - cardH);

  // Card background & shadow
  ctx.save();
  ctx.shadowColor = theme.cardShadow;
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 12;
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 34);
  ctx.fillStyle = theme.cardBg;
  ctx.fill();
  ctx.restore();

  ctx.save();
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 34);
  ctx.lineWidth = 2;
  ctx.strokeStyle = theme.cardBorder;
  ctx.stroke();
  ctx.restore();

  let cursorY = cardY + padTop;

  // Progress bar (like Kanji_Quiz_003.mp4)
  if (cfg.showProgressBar) {
    const segDur = Math.max(0.1, activeSegment.end - activeSegment.start);
    const ratio = Math.max(0, Math.min(1, (timeSec - activeSegment.start) / segDur));
    const barW = innerW;
    const barH = 10;
    const barX = cardX + innerPadX;

    ctx.save();
    drawRoundedRect(ctx, barX, cursorY, barW, barH, 5);
    ctx.fillStyle = theme.trackBg;
    ctx.fill();

    if (ratio > 0) {
      drawRoundedRect(ctx, barX, cursorY, Math.max(10, barW * ratio), barH, 5);
      ctx.fillStyle = theme.trackFill;
      ctx.fill();
    }
    ctx.restore();
    cursorY += progressH;
  }

  // Draw Japanese lines with Furigana & Karaoke Highlight
  for (const line of layoutInfo.lines) {
    let x = cardX + (cardW - line.totalWidth) / 2;
    const furiY = cursorY + layoutInfo.furiSize * 0.5;
    const jpY = cursorY + furiGap + layoutInfo.jpSize * 0.52;

    for (const tok of line.items) {
      const tStart = tok.start ?? activeSegment.start;
      const tEnd = tok.end ?? activeSegment.end;
      const isActive = timeSec >= tStart && timeSec <= tEnd;
      const isSpoken = timeSec > tEnd;
      const tokDur = Math.max(0.05, tEnd - tStart);
      const tokProgress = isActive ? Math.max(0, Math.min(1, (timeSec - tStart) / tokDur)) : isSpoken ? 1 : 0;

      // Active highlight box/pill
      if (isActive && cfg.highlightStyle === 'karaoke-pill') {
        ctx.save();
        const pillPadY = 6;
        const pillTop = cursorY + furiGap - pillPadY;
        const pillH = layoutInfo.jpSize + pillPadY * 2;
        drawRoundedRect(ctx, x - 2, pillTop, tok.boxW + 4, pillH, 16);
        ctx.fillStyle = theme.accentSoft;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = theme.accentBorder;
        ctx.stroke();
        ctx.restore();
      } else if (isActive && cfg.highlightStyle === 'shadow-reading') {
        ctx.save();
        const underY = cursorY + furiGap + layoutInfo.jpSize + 4;
        drawRoundedRect(ctx, x + 4, underY, Math.max(8, (tok.boxW - 8) * Math.max(0.25, tokProgress)), 6, 3);
        ctx.fillStyle = theme.accent;
        ctx.fill();
        ctx.restore();
      }

      const centerX = x + tok.boxW / 2;

      // Furigana above kanji
      if (tok.furi) {
        ctx.save();
        ctx.font = layoutInfo.furiFont;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = isActive || isSpoken ? theme.furiganaActive : theme.furigana;
        ctx.fillText(tok.furi, centerX, furiY);
        ctx.restore();
      }

      // Japanese surface text
      ctx.save();
      ctx.font = layoutInfo.jpFont;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      if (cfg.highlightStyle === 'karaoke-fill') {
        // Draw base color, then clip-fill accent from left to right!
        ctx.fillStyle = theme.textMuted;
        ctx.fillText(tok.surface, centerX, jpY);

        if (tokProgress > 0) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(x, cursorY + furiGap - 10, tok.boxW * tokProgress, layoutInfo.jpSize + 24);
          ctx.clip();
          ctx.fillStyle = theme.accent;
          ctx.fillText(tok.surface, centerX, jpY);
          ctx.restore();
        }
      } else {
        if (isActive) {
          ctx.fillStyle = theme.accent;
        } else if (isSpoken) {
          ctx.fillStyle = theme.accent;
          ctx.globalAlpha = 0.84;
        } else {
          ctx.fillStyle = theme.textMain;
        }
        ctx.fillText(tok.surface, centerX, jpY);
      }

      ctx.restore();

      x += tok.boxW + layoutInfo.tokenGap;
    }

    cursorY += jpLineHeight;
  }

  // Romaji lines
  if (romajiLines.length > 0) {
    cursorY += 8;
    ctx.save();
    ctx.font = romajiFont;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = theme.romaji;
    for (const rLine of romajiLines) {
      ctx.fillText(rLine, cardX + cardW / 2, cursorY + romajiLineH / 2);
      cursorY += romajiLineH;
    }
    ctx.restore();
    cursorY += 8;
  }

  // Divider if Vietnamese is shown
  if (viLines.length > 0) {
    ctx.save();
    ctx.strokeStyle = theme.cardBorder;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cardX + innerPadX + 40, cursorY + 4);
    ctx.lineTo(cardX + cardW - innerPadX - 40, cursorY + 4);
    ctx.stroke();
    ctx.restore();
    cursorY += 20;

    ctx.save();
    ctx.font = viFont;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = theme.viText;
    for (const vLine of viLines) {
      ctx.fillText(vLine, cardX + cardW / 2, cursorY + viLineH / 2);
      cursorY += viLineH;
    }
    ctx.restore();
  }

  // Shadow-reading mode: preview next sentence below main card if space allows
  if (cfg.highlightStyle === 'shadow-reading' && nextSegment) {
    const nextY = cardY + cardH + 18;
    if (nextY + 115 <= 1700) {
      drawNextPreviewCard(ctx, cardX, nextY, cardW, innerW, nextSegment, cfg, theme, 'Tiếp theo');
    }
  }
}

function drawNextPreviewCard(ctx, cardX, cardY, cardW, innerW, nextSeg, cfg, theme, labelText) {
  const uiFont = cfg.fontFamilyUI || DEFAULT_CONFIG.fontFamilyUI;
  const nextH = 104;
  ctx.save();
  drawRoundedRect(ctx, cardX, cardY, cardW, nextH, 24);
  ctx.fillStyle = theme.nextCardBg;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = theme.cardBorder;
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = `700 20px ${uiFont}`;
  ctx.fillStyle = theme.accent;
  ctx.fillText(labelText.toUpperCase(), cardX + 32, cardY + 32);

  ctx.font = `600 32px ${cfg.fontFamilyJP}`;
  ctx.fillStyle = theme.textMuted;
  let jpText = nextSeg.jp || '';
  while (ctx.measureText(jpText).width > innerW && jpText.length > 4) {
    jpText = jpText.slice(0, -2) + '…';
  }
  ctx.fillText(jpText, cardX + 32, cardY + 70);
  ctx.restore();
}
