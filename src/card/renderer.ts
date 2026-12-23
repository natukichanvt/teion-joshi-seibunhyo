import { SCORING_CONFIG_V0_1_0 } from '../config/scoring-v0.1.0';
import type { ResultCardData } from '../types/domain';

const FONT_STACK =
  '"Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic UI", "Yu Gothic", "Noto Sans CJK JP", "Noto Sans JP", "Meiryo", system-ui, sans-serif';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function hzToNoteName(hz: number | null): string {
  if (!hz || !Number.isFinite(hz) || hz <= 0) return '-';
  const midi = Math.round(69 + 12 * Math.log2(hz / 440));
  const note = NOTE_NAMES[((midi % 12) + 12) % 12];
  const octave = Math.floor(midi / 12) - 1;
  return `${note}${octave}付近`;
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function fillTextFit(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  startSize: number,
  minSize: number,
  weight: string | number = 700
): number {
  let size = startSize;
  ctx.font = `${weight} ${size}px ${FONT_STACK}`;
  while (size > minSize && ctx.measureText(text).width > maxWidth) {
    size -= 1;
    ctx.font = `${weight} ${size}px ${FONT_STACK}`;
  }
  let output = text;
  if (ctx.measureText(output).width > maxWidth) {
    while (output.length > 1 && ctx.measureText(`${output}…`).width > maxWidth) {
      output = output.slice(0, -1);
    }
    output = `${output}…`;
  }
  ctx.fillText(output, x, y);
  return size;
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const rawParagraphs = text.split('\n');
  const lines: string[] = [];
  for (const para of rawParagraphs) {
    let current = '';
    for (const ch of Array.from(para)) {
      const candidate = current + ch;
      if (current.length > 0 && ctx.measureText(candidate).width > maxWidth) {
        lines.push(current);
        current = ch;
        if (lines.length >= maxLines) break;
      } else {
        current = candidate;
      }
    }
    if (lines.length >= maxLines) break;
    if (current.length > 0) lines.push(current);
    if (lines.length >= maxLines) break;
  }
  return lines.slice(0, maxLines);
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('icon load failed'));
    img.src = src;
  });
}

function formatConditionSummary(result: ResultCardData): string {
  const modeLabel = result.input.mode === 'standard' ? '話し声' : 'クリップ';
  const secs = Math.round(result.input.speech_seconds);
  const confSuffix = result.confidence === 'B' ? '・参考値' : result.confidence === 'C' ? '・暫定' : '';
  return `${modeLabel} ${secs}秒 / 信頼度${result.confidence}${confSuffix}`;
}

export async function renderResultCard(
  canvas: HTMLCanvasElement,
  result: ResultCardData
): Promise<void> {
  const W = SCORING_CONFIG_V0_1_0.cardSize.width;
  const H = SCORING_CONFIG_V0_1_0.cardSize.height;
  canvas.width = W;
  canvas.height = H;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D コンテキストを初期化できませんでした。');
  }

  // 1. Background (dark teal-slate gradient matching mock)
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#0a1c22');
  bg.addColorStop(0.5, '#0e2930');
  bg.addColorStop(1, '#09181d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Subtle decorative arcs / glow
  const glow = ctx.createRadialGradient(W * 0.85, H * 0.08, 40, W * 0.85, H * 0.08, 520);
  glow.addColorStop(0, 'rgba(65, 204, 198, 0.16)');
  glow.addColorStop(1, 'rgba(65, 204, 198, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  const pad = 60;

  // 2. Eyebrow & Header
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#e6c88a';
  ctx.font = `700 26px ${FONT_STACK}`;
  ctx.fillText('VOICE COMPONENT LAB', pad, 56);

  // Decorative waveform bars (top right)
  const waveHeights = [18, 34, 24, 48, 30, 56, 20, 44, 62, 36, 28, 52, 22, 42, 68, 32, 48, 24, 58, 38, 26, 46, 30, 20];
  const waveColors = ['#48d6cc', '#48d6cc', '#f4c27f', '#48d6cc', '#48d6cc', '#f198b8', '#48d6cc', '#f4c27f'];
  const waveStartX = W - pad - waveHeights.length * 17;
  const waveCenterY = 122;
  waveHeights.forEach((h, i) => {
    ctx.fillStyle = waveColors[i % waveColors.length];
    roundRectPath(ctx, waveStartX + i * 17, waveCenterY - h / 2, 9, h, 4.5);
    ctx.fill();
  });

  // Main Title
  ctx.fillStyle = '#f5f1e6';
  ctx.font = `800 76px ${FONT_STACK}`;
  ctx.fillText('低音女子 成分表', pad, 96);

  ctx.fillStyle = 'rgba(245, 241, 230, 0.78)';
  ctx.font = `500 29px ${FONT_STACK}`;
  ctx.fillText('低いのに、響きは女性らしい。その成分を見える化するカード', pad, 194);

  // 3. Profile row + Type badge
  const profileY = 258;
  const badgeW = 340;
  const badgeH = 74;
  const badgeX = W - pad - badgeW;

  let textStartX = pad;
  if (result.profile.iconDataUrl) {
    try {
      const img = await loadImage(result.profile.iconDataUrl);
      const size = 86;
      ctx.save();
      ctx.beginPath();
      ctx.arc(pad + size / 2, profileY + size / 2 - 4, size / 2, 0, Math.PI * 2);
      ctx.closePath();
      ctx.clip();
      ctx.drawImage(img, pad, profileY - 4, size, size);
      ctx.restore();

      ctx.strokeStyle = 'rgba(245, 241, 230, 0.45)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(pad + size / 2, profileY + size / 2 - 4, size / 2, 0, Math.PI * 2);
      ctx.stroke();

      textStartX = pad + size + 22;
    } catch {
      // Fallback cleanly without icon
      textStartX = pad;
    }
  }

  const nameMaxW = badgeX - textStartX - 24;
  const displayName = result.profile.displayName.trim() || 'ななしさん';
  ctx.fillStyle = '#f5f1e6';
  fillTextFit(ctx, displayName, textStartX, profileY, nameMaxW, 44, 26, 800);

  const handleText = result.profile.handle.trim();
  const subMeta = [handleText, formatConditionSummary(result)].filter(Boolean).join('   ');
  ctx.fillStyle = 'rgba(245, 241, 230, 0.68)';
  fillTextFit(ctx, subMeta, textStartX, profileY + 54, nameMaxW, 23, 17, 500);

  // Type Pill Badge
  roundRectPath(ctx, badgeX, profileY + 4, badgeW, badgeH, 37);
  ctx.fillStyle = '#f5efe2';
  ctx.fill();
  ctx.fillStyle = '#0f2b31';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  fillTextFit(ctx, result.type, badgeX + badgeW / 2, profileY + 4 + badgeH / 2 + 1, badgeW - 36, 36, 22, 800);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';

  // 4. Primary Score Cards (2 columns)
  const cardGap = 28;
  const primaryY = 366;
  const primaryW = (W - pad * 2 - cardGap) / 2;
  const primaryH = 304;

  const lowScore = Math.round(result.scores.low_voice);
  const femScore = Math.round(result.scores.feminine_component);

  // Left card: 低音度
  roundRectPath(ctx, pad, primaryY, primaryW, primaryH, 28);
  ctx.fillStyle = 'rgba(17, 68, 74, 0.72)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(72, 214, 204, 0.45)';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  ctx.fillStyle = '#48d6cc';
  ctx.beginPath();
  ctx.arc(pad + 38, primaryY + 48, 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#e7f5f4';
  ctx.font = `700 33px ${FONT_STACK}`;
  ctx.fillText('低音度', pad + 60, primaryY + 30);

  ctx.fillStyle = '#f5f1e6';
  ctx.font = `800 112px ${FONT_STACK}`;
  ctx.fillText(String(lowScore), pad + 32, primaryY + 86);
  const lowNumW = ctx.measureText(String(lowScore)).width;
  ctx.fillStyle = 'rgba(245, 241, 230, 0.65)';
  ctx.font = `600 34px ${FONT_STACK}`;
  ctx.fillText('/ 100', pad + 44 + lowNumW, primaryY + 148);

  // Bar
  const barX1 = pad + 32;
  const barY1 = primaryY + 206;
  const barW = primaryW - 64;
  roundRectPath(ctx, barX1, barY1, barW, 18, 9);
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.fill();
  roundRectPath(ctx, barX1, barY1, Math.max(18, (barW * lowScore) / 100), 18, 9);
  ctx.fillStyle = '#48d6cc';
  ctx.fill();

  const f0Med = result.raw.f0_median_hz !== null ? `${Math.round(result.raw.f0_median_hz)} Hz` : '-';
  const noteStr = hzToNoteName(result.raw.f0_median_hz);
  const below150 =
    result.raw.below_150_ratio !== null ? `${Math.round(result.raw.below_150_ratio * 100)}%` : '-';
  const f0P10 = result.raw.f0_p10_hz !== null ? `${Math.round(result.raw.f0_p10_hz)}Hz` : '-';

  ctx.fillStyle = '#e7f5f4';
  ctx.font = `700 24px ${FONT_STACK}`;
  ctx.fillText(`中央値 ${f0Med} ・ ${noteStr}`, pad + 32, primaryY + 236);
  ctx.fillStyle = 'rgba(231, 245, 244, 0.72)';
  ctx.font = `500 21px ${FONT_STACK}`;
  ctx.fillText(`150Hz未満 ${below150}   下位10% ${f0P10}`, pad + 32, primaryY + 266);

  // Right card: 女性らしさ成分
  const rightX = pad + primaryW + cardGap;
  roundRectPath(ctx, rightX, primaryY, primaryW, primaryH, 28);
  ctx.fillStyle = 'rgba(54, 34, 49, 0.74)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(241, 152, 184, 0.45)';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  ctx.fillStyle = '#f198b8';
  ctx.beginPath();
  ctx.arc(rightX + 38, primaryY + 48, 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f9edf2';
  ctx.font = `700 33px ${FONT_STACK}`;
  ctx.fillText('女性らしさ成分', rightX + 60, primaryY + 30);

  ctx.fillStyle = '#f5f1e6';
  ctx.font = `800 112px ${FONT_STACK}`;
  ctx.fillText(String(femScore), rightX + 32, primaryY + 86);
  const femNumW = ctx.measureText(String(femScore)).width;
  ctx.fillStyle = 'rgba(245, 241, 230, 0.65)';
  ctx.font = `600 34px ${FONT_STACK}`;
  ctx.fillText('/ 100', rightX + 44 + femNumW, primaryY + 148);

  const barX2 = rightX + 32;
  roundRectPath(ctx, barX2, barY1, barW, 18, 9);
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.fill();
  roundRectPath(ctx, barX2, barY1, Math.max(18, (barW * femScore) / 100), 18, 9);
  ctx.fillStyle = '#f198b8';
  ctx.fill();

  ctx.fillStyle = '#f9edf2';
  ctx.font = `700 24px ${FONT_STACK}`;
  ctx.fillText('共鳴・柔らかさ・抑揚の合成', rightX + 32, primaryY + 236);
  ctx.fillStyle = 'rgba(249, 237, 242, 0.72)';
  ctx.font = `500 21px ${FONT_STACK}`;
  ctx.fillText('音高（F0）を除いて判定', rightX + 32, primaryY + 266);

  // 5. Cream Breakdown Card
  const breakY = 706;
  const breakH = 408;
  roundRectPath(ctx, pad, breakY, W - pad * 2, breakH, 30);
  ctx.fillStyle = '#f5efe2';
  ctx.fill();

  ctx.fillStyle = '#182c31';
  ctx.font = `800 34px ${FONT_STACK}`;
  ctx.fillText('成分の内訳', pad + 42, breakY + 34);

  // 0 —— 100 legend
  ctx.fillStyle = '#5f6b6d';
  ctx.font = `600 22px ${FONT_STACK}`;
  const barColX = pad + 324;
  const barColW = W - pad * 2 - 470;
  ctx.fillText('0', barColX, breakY + 42);
  ctx.textAlign = 'right';
  ctx.fillText('100', barColX + barColW, breakY + 42);
  ctx.textAlign = 'left';
  ctx.strokeStyle = 'rgba(24,44,49,0.22)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(barColX + 26, breakY + 54);
  ctx.lineTo(barColX + barColW - 50, breakY + 54);
  ctx.stroke();

  const items: Array<{ label: string; sub: string; score: number; color: string }> = [
    { label: '女性共鳴', sub: '響きの軽さ', score: Math.round(result.scores.feminine_resonance), color: '#f198b8' },
    { label: '柔らかさ', sub: '息と立ち上がり', score: Math.round(result.scores.softness), color: '#f1b36b' },
    { label: '抑揚', sub: '音高の動き', score: Math.round(result.scores.intonation), color: '#79aef0' },
    { label: '重厚さ', sub: '胸声感・低域の厚み', score: Math.round(result.scores.heaviness), color: '#39d0c4' }
  ];

  items.forEach((item, idx) => {
    const rowY = breakY + 104 + idx * 72;
    ctx.fillStyle = '#182c31';
    ctx.font = `800 30px ${FONT_STACK}`;
    ctx.fillText(item.label, pad + 42, rowY);

    ctx.fillStyle = '#5c6a6d';
    ctx.font = `500 19px ${FONT_STACK}`;
    ctx.fillText(item.sub, pad + 42, rowY + 36);

    roundRectPath(ctx, barColX, rowY + 16, barColW, 24, 12);
    ctx.fillStyle = '#dfd4c0';
    ctx.fill();

    const fillW = Math.max(24, (barColW * Math.max(0, Math.min(100, item.score))) / 100);
    roundRectPath(ctx, barColX, rowY + 16, fillW, 24, 12);
    ctx.fillStyle = item.color;
    ctx.fill();

    ctx.fillStyle = '#182c31';
    ctx.font = `800 38px ${FONT_STACK}`;
    ctx.textAlign = 'right';
    ctx.fillText(String(item.score), W - pad - 42, rowY + 4);
    ctx.textAlign = 'left';
  });

  // 6. Bottom Two Panels (ひとこと & 成分マップ)
  const botY = 1148;
  const botH = 266;
  const commentW = 678;
  const mapW = W - pad * 2 - commentW - cardGap;
  const mapX = pad + commentW + cardGap;

  // Comment panel
  roundRectPath(ctx, pad, botY, commentW, botH, 26);
  ctx.fillStyle = 'rgba(13, 38, 44, 0.85)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(245, 241, 230, 0.22)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#e6c88a';
  ctx.font = `700 28px ${FONT_STACK}`;
  ctx.fillText('ひとこと', pad + 34, botY + 26);

  ctx.fillStyle = '#f5f1e6';
  ctx.font = `700 30px ${FONT_STACK}`;
  const commentLines = wrapLines(ctx, result.comment, commentW - 68, 3);
  commentLines.forEach((line, i) => {
    ctx.fillText(line, pad + 34, botY + 78 + i * 44);
  });

  const tagSummary =
    result.tags.length > 0 ? result.tags.join(' ・ ') : result.strengthLabel;
  ctx.fillStyle = '#48d6cc';
  fillTextFit(ctx, tagSummary, pad + 34, botY + 216, commentW - 68, 22, 16, 700);

  // Component Map panel
  roundRectPath(ctx, mapX, botY, mapW, botH, 26);
  ctx.fillStyle = 'rgba(13, 38, 44, 0.85)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(245, 241, 230, 0.22)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#e6c88a';
  ctx.font = `700 28px ${FONT_STACK}`;
  ctx.fillText('成分マップ', mapX + 28, botY + 26);

  ctx.fillStyle = 'rgba(245, 241, 230, 0.76)';
  ctx.font = `500 20px ${FONT_STACK}`;
  ctx.fillText(`縦：女性らしさ ${femScore}`, mapX + 28, botY + 64);

  // 2x2 Quadrant Grid
  const gx = mapX + 28;
  const gy = botY + 98;
  const gw = mapW - 56;
  const gh = 114;

  // TL (low low_voice, high feminine)
  ctx.fillStyle = '#533544';
  ctx.fillRect(gx, gy, gw / 2, gh / 2);
  // TR (high low_voice, high feminine)
  ctx.fillStyle = '#1b646a';
  ctx.fillRect(gx + gw / 2, gy, gw / 2, gh / 2);
  // BL (low low_voice, low feminine)
  ctx.fillStyle = '#1c3941';
  ctx.fillRect(gx, gy + gh / 2, gw / 2, gh / 2);
  // BR (high low_voice, low feminine)
  ctx.fillStyle = '#6c563a';
  ctx.fillRect(gx + gw / 2, gy + gh / 2, gw / 2, gh / 2);

  ctx.strokeStyle = 'rgba(245, 241, 230, 0.55)';
  ctx.lineWidth = 2;
  ctx.strokeRect(gx, gy, gw, gh);
  ctx.beginPath();
  ctx.moveTo(gx + gw / 2, gy);
  ctx.lineTo(gx + gw / 2, gy + gh);
  ctx.moveTo(gx, gy + gh / 2);
  ctx.lineTo(gx + gw, gy + gh / 2);
  ctx.stroke();

  // Plot point
  const px = gx + (Math.max(0, Math.min(100, lowScore)) / 100) * gw;
  const py = gy + (1 - Math.max(0, Math.min(100, femScore)) / 100) * gh;
  ctx.fillStyle = 'rgba(245, 241, 230, 0.32)';
  ctx.beginPath();
  ctx.arc(px, py, 20, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f5f1e6';
  ctx.beginPath();
  ctx.arc(px, py, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#e6c88a';
  ctx.beginPath();
  ctx.arc(px, py, 6, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(245, 241, 230, 0.78)';
  ctx.font = `600 20px ${FONT_STACK}`;
  ctx.fillText('低音度 →', gx, gy + gh + 16);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#f5f1e6';
  ctx.font = `800 22px ${FONT_STACK}`;
  ctx.fillText(String(lowScore), gx + gw, gy + gh + 14);
  ctx.textAlign = 'left';

  // 7. Footer (hashtag, scoring_version, confidence, disclaimer)
  const footY = 1442;
  ctx.fillStyle = '#e6c88a';
  ctx.font = `700 24px ${FONT_STACK}`;
  ctx.fillText(SCORING_CONFIG_V0_1_0.hashtag, pad, footY);

  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(245, 241, 230, 0.72)';
  ctx.font = `500 20px ${FONT_STACK}`;
  ctx.fillText(
    `v${result.scoring_version} ・ 信頼度${result.confidence} ・ ${SCORING_CONFIG_V0_1_0.disclaimerShort}`,
    W - pad,
    footY + 3
  );
  ctx.textAlign = 'left';
}
