import QRCode from 'qrcode';

/**
 * Draws one QR sign as a print-ready image (300 dpi) on a canvas, so it can be uploaded to photo-print sites
 * (4x6, 5x7, 8x10) that don't take PDFs. Mirrors the printable sign on the QR signs page.
 */
export interface SignImageOpts {
  wIn: number; hIn: number; fontPt: number; qrIn: number;
  first: string; second?: string;
  url: string; line2?: string;
  bw: boolean;
}

const DPI = 300;
const DISPLAY = '"Playfair Display", Georgia, serif';
const SANS = '"Inter", system-ui, sans-serif';

function cssVar(name: string, fallback: string) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

type Seg = { text: string; font: string; color: string };

/** Words that fit in maxW, broken onto as many lines as needed. */
function wrap(ctx: CanvasRenderingContext2D, text: string, font: string, maxW: number) {
  ctx.font = font;
  const words = text.split(' ');
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const t = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(t).width <= maxW || !cur) cur = t;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines;
}

function segWidth(ctx: CanvasRenderingContext2D, segs: Seg[]) {
  return segs.reduce((w, s) => { ctx.font = s.font; return w + ctx.measureText(s.text).width; }, 0);
}

function drawSegs(ctx: CanvasRenderingContext2D, segs: Seg[], cx: number, baseline: number) {
  let x = cx - segWidth(ctx, segs) / 2;
  for (const s of segs) {
    ctx.font = s.font; ctx.fillStyle = s.color; ctx.textAlign = 'left';
    ctx.fillText(s.text, x, baseline);
    x += ctx.measureText(s.text).width;
  }
}

/** Letter-spaced text (canvas letterSpacing isn't available in every browser). */
function drawSpaced(ctx: CanvasRenderingContext2D, text: string, font: string, color: string, spacing: number, cx: number, baseline: number) {
  ctx.font = font; ctx.fillStyle = color; ctx.textAlign = 'left';
  const widths = [...text].map((ch) => ctx.measureText(ch).width);
  const total = widths.reduce((a, b) => a + b, 0) + spacing * (text.length - 1);
  let x = cx - total / 2;
  [...text].forEach((ch, i) => { ctx.fillText(ch, x, baseline); x += widths[i] + spacing; });
}

export async function drawSignImage(o: SignImageOpts): Promise<HTMLCanvasElement> {
  await Promise.all([
    document.fonts.load(`900 40px ${DISPLAY}`), document.fonts.load(`700 40px ${DISPLAY}`),
    document.fonts.load(`italic 700 40px ${DISPLAY}`), document.fonts.load(`400 40px ${SANS}`), document.fonts.load(`500 40px ${SANS}`),
  ]).catch(() => undefined);

  const W = Math.round(o.wIn * DPI), H = Math.round(o.hIn * DPI);
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d')!;
  const C = o.bw
    ? { bg: '#ffffff', ink: '#000000', accent: '#000000', amp: '#000000', frame: '#000000', line: '#000000' }
    : {
        bg: cssVar('--color-ivory', '#F3ECDD'), ink: cssVar('--color-ink', '#14110F'), accent: cssVar('--color-oxblood', '#5A1A22'),
        amp: cssVar('--color-gold', '#C9A35A'), frame: cssVar('--color-oxblood', '#5A1A22'), line: cssVar('--color-gold', '#C9A35A'),
      };
  const f = (o.fontPt * DPI) / 72; // 1em in pixels

  // Background fills the whole image (photo printers trim a little off the edges).
  ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H);
  const inset = 0.15 * DPI;
  const frameW = (o.bw ? (o.wIn >= 8 ? 4 : 3) : (o.wIn >= 8 ? 10 : 6)) * (DPI / 96);
  ctx.strokeStyle = C.frame; ctx.lineWidth = frameW;
  ctx.strokeRect(inset + frameW / 2, inset + frameW / 2, W - 2 * inset - frameW, H - 2 * inset - frameW);
  const lineIn = inset + frameW + 0.55 * f;
  ctx.strokeStyle = C.line; ctx.lineWidth = (o.bw ? 1 : 1.5) * (DPI / 96);
  ctx.strokeRect(lineIn, lineIn, W - 2 * lineIn, H - 2 * lineIn);

  const maxW = W - 2 * (lineIn + 0.35 * f);
  const cx = W / 2;

  // Build the stack top to bottom, then centre it vertically.
  type Block = { h: number; gap: number; draw: (top: number) => void };
  const blocks: Block[] = [];
  const textBlock = (lines: Seg[][], size: number, gap: number, lh = 1.25) => {
    blocks.push({
      h: lines.length * size * lh, gap,
      draw: (top) => lines.forEach((segs, i) => drawSegs(ctx, segs, cx, top + size * lh * i + size * (lh / 2 + 0.35))),
    });
  };

  // "THE HOUSE OF"
  const s1 = 0.7 * f;
  blocks.push({ h: s1 * 1.3, gap: 0, draw: (top) => drawSpaced(ctx, 'THE HOUSE OF', `500 ${s1}px ${SANS}`, C.accent, 0.4 * s1, cx, top + s1 * 1.0) });

  // Couple names, "&" in gold italic; breaks before "&" if it doesn't fit on one line.
  const s2 = 2.2 * f;
  const nameFont = `900 ${s2}px ${DISPLAY}`, ampFont = `italic 700 ${s2}px ${DISPLAY}`;
  const one: Seg[] = o.second
    ? [{ text: `${o.first} `, font: nameFont, color: C.ink }, { text: '&', font: ampFont, color: C.amp }, { text: ` ${o.second}`, font: nameFont, color: C.ink }]
    : [{ text: o.first, font: nameFont, color: C.ink }];
  const nameLines = segWidth(ctx, one) <= maxW || !o.second
    ? [one]
    : [[{ text: o.first, font: nameFont, color: C.ink }], [{ text: '& ', font: ampFont, color: C.amp }, { text: o.second, font: nameFont, color: C.ink }]];
  textBlock(nameLines, s2, 0.15 * f, 1.15);

  textBlock([[{ text: 'Make Your Picks', font: `700 ${1.5 * f}px ${DISPLAY}`, color: C.ink }]], 1.5 * f, 0.3 * f);

  // QR code
  const qrPx = o.qrIn * DPI;
  const qr = QRCode.create(o.url, { errorCorrectionLevel: 'M' });
  blocks.push({
    h: qrPx, gap: 0.6 * f,
    draw: (top) => {
      const n = qr.modules.size, cell = qrPx / n, left = cx - qrPx / 2;
      ctx.fillStyle = '#14110F';
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
        if (qr.modules.get(r, c)) ctx.fillRect(Math.floor(left + c * cell), Math.floor(top + r * cell), Math.ceil(cell), Math.ceil(cell));
      }
    },
  });

  // "Or visit: address" right under the QR code
  const urlText = o.url.replace(/^https?:\/\//, '').replace(/\/$/, '');
  blocks.push({
    h: 0.75 * f * 1.25, gap: 0.45 * f,
    draw: (top) => {
      const label: Seg = { text: 'Or visit: ', font: `400 ${0.75 * f}px ${SANS}`, color: C.ink };
      const addr: Seg = { text: urlText, font: `700 ${0.75 * f}px ${SANS}`, color: C.ink };
      const w = segWidth(ctx, [label, addr]);
      ctx.globalAlpha = 0.7; drawSegs(ctx, [label], cx - w / 2 + segWidth(ctx, [label]) / 2, top + 0.75 * f);
      ctx.globalAlpha = 1; drawSegs(ctx, [addr], cx + w / 2 - segWidth(ctx, [addr]) / 2, top + 0.75 * f);
    },
  });

  // Bottom group: instructions and payment details, sitting near the bottom of the sign.
  const top = blocks.splice(0);
  const plain = (text: string, size: number, color: string, gap: number, weight = 400) =>
    textBlock(wrap(ctx, text, `${weight} ${size}px ${SANS}`, maxW).map((t) => [{ text: t, font: `${weight} ${size}px ${SANS}`, color }]), size, gap);
  // Bold instructions: one line if it fits, otherwise an even break after the comma.
  {
    const font = `700 ${f}px ${SANS}`;
    const one = 'Scan, type your name, and call the night.';
    const lines = wrap(ctx, one, font, maxW).length === 1 ? [one] : ['Scan, type your name,', 'and call the night.'];
    textBlock(lines.map((t) => [{ text: t, font, color: C.ink }]), f, 0);
  }
  if (o.line2) plain(o.line2, 0.8 * f, C.ink, 0.3 * f);
  const bottom = blocks.splice(0);

  const pad = lineIn + 0.9 * f;
  const height = (bs: Block[]) => bs.reduce((t, b, i) => t + b.h + (i ? b.gap : 0), 0);
  let y = pad;
  top.forEach((b, i) => { if (i) y += b.gap; b.draw(y); y += b.h; });
  y = H - pad - height(bottom);
  bottom.forEach((b, i) => { if (i) y += b.gap; b.draw(y); y += b.h; });
  return cv;
}

/** Save the canvas as a JPG file (the format every photo-print site accepts). */
export function downloadCanvas(cv: HTMLCanvasElement, filename: string) {
  return new Promise<void>((resolve) => {
    cv.toBlob((blob) => {
      if (!blob) return resolve();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      resolve();
    }, 'image/jpeg', 0.95);
  });
}
