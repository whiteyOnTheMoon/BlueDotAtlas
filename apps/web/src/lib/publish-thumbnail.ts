'use client';

/**
 * Roadmap 141 (DEC-188): the YouTube thumbnail, drawn in the browser after the one approved
 * master layout (assets/brand/thumbnails/template.svg, DEC-017): a frame of the film as the
 * picture, dark scrim on the left, the approved logo top left, the title in Space Grotesk 700
 * on the left (one accent line), a turquoise underline and border. 1280×720 JPEG.
 */
export const THUMB_W = 1280;
export const THUMB_H = 720;
const FONT = '"Space Grotesk"';

/** Seeks the video and returns the frame as a canvas. */
export function grabFrame(video: HTMLVideoElement, seconds: number): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    const done = () => {
      video.removeEventListener('seeked', done);
      const c = document.createElement('canvas');
      c.width = video.videoWidth || 1920;
      c.height = video.videoHeight || 1080;
      const ctx = c.getContext('2d');
      if (!ctx) return reject(new Error('no canvas'));
      ctx.drawImage(video, 0, 0, c.width, c.height);
      resolve(c);
    };
    video.addEventListener('seeked', done);
    video.addEventListener('error', () => reject(new Error('video error')), { once: true });
    video.currentTime = Math.max(0, seconds);
  });
}

/** Brand background for browsers that cannot decode the film (template's deep-sea motif). */
export function brandBackground(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 1920;
  c.height = 1080;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#04375B';
  ctx.fillRect(0, 0, 1920, 1080);
  const glow = ctx.createRadialGradient(1467, 565, 40, 1467, 565, 700);
  glow.addColorStop(0, 'rgba(22,188,235,0.45)');
  glow.addColorStop(1, 'rgba(2,25,52,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 1920, 1080);
  ctx.lineWidth = 24;
  ['#0BB2DC', '#8ADDF0', '#0EC4ED', '#C1F5FF', '#37D6C4'].forEach((color, i) => {
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.5;
    ctx.beginPath();
    ctx.ellipse(1467, 540, 600 - i * 110, 360 - i * 66, -0.26, 0, Math.PI * 2);
    ctx.stroke();
  });
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#19B7F4';
  ctx.beginPath();
  ctx.arc(1480, 545, 34, 0, Math.PI * 2);
  ctx.fill();
  return c;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image ' + src));
    img.src = src;
  });
}

/** Splits the upper-case title into at most four lines that fit the left column. */
export function titleLines(
  ctx: CanvasRenderingContext2D,
  title: string,
  maxWidth = 620,
): { lines: string[]; size: number } {
  const words = title.toUpperCase().split(/\s+/).filter(Boolean);
  for (let size = 91; size >= 48; size -= 4) {
    ctx.font = `700 ${size}px ${FONT}, Arial, sans-serif`;
    const lines: string[] = [];
    let line = '';
    for (const w of words) {
      const next = line ? line + ' ' + w : w;
      if (ctx.measureText(next).width <= maxWidth || !line) line = next;
      else {
        lines.push(line);
        line = w;
      }
    }
    if (line) lines.push(line);
    if (lines.length <= 4 && lines.every((l) => ctx.measureText(l).width <= maxWidth))
      return { lines, size };
  }
  ctx.font = `700 48px ${FONT}, Arial, sans-serif`;
  return {
    lines:
      words
        .slice(0, 12)
        .join(' ')
        .match(/.{1,22}(\s|$)/g)
        ?.slice(0, 4) ?? [],
    size: 48,
  };
}

export async function drawThumbnail(frame: CanvasImageSource, title: string) {
  await document.fonts?.load(`700 91px ${FONT}`).catch(() => undefined);
  const c = document.createElement('canvas');
  c.width = THUMB_W;
  c.height = THUMB_H;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#071522';
  ctx.fillRect(0, 0, THUMB_W, THUMB_H);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(32, 32, 1216, 656, 22);
  ctx.clip();
  // The picture fills the frame (cover), weighted to the right like the template's motif.
  const fw = (frame as HTMLCanvasElement).width || THUMB_W;
  const fh = (frame as HTMLCanvasElement).height || THUMB_H;
  const scale = Math.max(THUMB_W / fw, THUMB_H / fh);
  ctx.drawImage(frame, THUMB_W - fw * scale, (THUMB_H - fh * scale) / 2, fw * scale, fh * scale);
  const scrim = ctx.createLinearGradient(32, 0, 1248, 0);
  scrim.addColorStop(0, 'rgba(2,25,52,0.96)');
  scrim.addColorStop(0.36, 'rgba(2,25,52,0.87)');
  scrim.addColorStop(0.57, 'rgba(2,25,52,0.35)');
  scrim.addColorStop(0.8, 'rgba(2,25,52,0)');
  ctx.fillStyle = scrim;
  ctx.fillRect(32, 32, 1216, 656);
  ctx.restore();
  ctx.strokeStyle = '#37D6C4';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.roundRect(32, 32, 1216, 656, 22);
  ctx.stroke();
  const logo = await loadImage('/brand/logo-dark.svg').catch(() => null);
  if (logo) ctx.drawImage(logo, 79, 72, 395, 96);
  const { lines, size } = titleLines(ctx, title);
  const step = Math.round(size * 1.13);
  const last = 585;
  const first = Math.max(250, last - step * (lines.length - 1));
  ctx.font = `700 ${size}px ${FONT}, Arial, sans-serif`;
  ctx.textBaseline = 'alphabetic';
  if ('letterSpacing' in ctx) (ctx as { letterSpacing: string }).letterSpacing = '-2.8px';
  lines.forEach((line, i) => {
    ctx.fillStyle = lines.length > 1 && i === lines.length - 2 ? '#10AAEC' : '#F2F9FF';
    ctx.fillText(line, 86, first + i * step);
  });
  ctx.fillStyle = '#37D6C4';
  ctx.fillRect(87, first + (lines.length - 1) * step + 37, 134, 10);
  return c;
}

export function canvasJpeg(c: HTMLCanvasElement, quality = 0.9): Promise<Blob> {
  return new Promise((resolve, reject) =>
    c.toBlob((b) => (b ? resolve(b) : reject(new Error('no jpeg'))), 'image/jpeg', quality),
  );
}
