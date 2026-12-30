type RgbTuple = [number, number, number];

const SAMPLE_SIZE = 64;
const MIN_ALPHA = 128;
const MIN_LUMINANCE = 15;
const MAX_LUMINANCE = 240;
const MEDIAN_CUT_DEPTH = 3;

function loadImage(imgSrc: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to load avatar image"));
    img.src = imgSrc;
  });
}

function medianCut(pixels: RgbTuple[], depth: number): RgbTuple[][] {
  if (depth <= 0 || pixels.length <= 1) {
    return pixels.length > 0 ? [pixels] : [];
  }

  let minR = 255;
  let maxR = 0;
  let minG = 255;
  let maxG = 0;
  let minB = 255;
  let maxB = 0;

  for (const [r, g, b] of pixels) {
    if (r < minR) minR = r;
    if (r > maxR) maxR = r;
    if (g < minG) minG = g;
    if (g > maxG) maxG = g;
    if (b < minB) minB = b;
    if (b > maxB) maxB = b;
  }

  const rangeR = maxR - minR;
  const rangeG = maxG - minG;
  const rangeB = maxB - minB;
  const channel: 0 | 1 | 2 = rangeR >= rangeG && rangeR >= rangeB ? 0 : rangeG >= rangeB ? 1 : 2;

  const sorted = [...pixels].sort((a, b) => a[channel] - b[channel]);
  const mid = Math.floor(sorted.length / 2);
  return [...medianCut(sorted.slice(0, mid), depth - 1), ...medianCut(sorted.slice(mid), depth - 1)];
}

function averageBucket(bucket: RgbTuple[]): RgbTuple {
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  for (const [r, g, b] of bucket) {
    sumR += r;
    sumG += g;
    sumB += b;
  }
  const count = Math.max(1, bucket.length);
  return [Math.round(sumR / count), Math.round(sumG / count), Math.round(sumB / count)];
}

function hsvSaturation([r, g, b]: RgbTuple): number {
  const max = Math.max(r, g, b);
  if (max === 0) return 0;
  const min = Math.min(r, g, b);
  return (max - min) / max;
}

function rgbToHex([r, g, b]: RgbTuple): string {
  const hex = (value: number) => Math.max(0, Math.min(255, value)).toString(16).padStart(2, "0");
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

export async function extractColorsFromImage(imgSrc: string): Promise<[string, string, string]> {
  const img = await loadImage(imgSrc);
  const canvas = document.createElement("canvas");
  canvas.width = SAMPLE_SIZE;
  canvas.height = SAMPLE_SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas 2D context is unavailable");
  }

  ctx.drawImage(img, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
  const { data } = ctx.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE);

  const pixels: RgbTuple[] = [];
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]!;
    const g = data[i + 1]!;
    const b = data[i + 2]!;
    const a = data[i + 3]!;
    if (a < MIN_ALPHA) continue;
    const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
    if (luminance < MIN_LUMINANCE || luminance > MAX_LUMINANCE) continue;
    pixels.push([r, g, b]);
  }

  if (pixels.length < 3) {
    throw new Error("Not enough color data in the avatar");
  }

  const buckets = medianCut(pixels, MEDIAN_CUT_DEPTH);
  const averaged = buckets
    .map((bucket) => ({ color: averageBucket(bucket), count: bucket.length }))
    .sort((left, right) => {
      const satDiff = hsvSaturation(right.color) - hsvSaturation(left.color);
      return satDiff !== 0 ? satDiff : right.count - left.count;
    })
    .map((entry) => entry.color);

  const primary = averaged[0]!;
  const secondary = averaged[1] ?? primary;
  const tertiary = averaged[2] ?? secondary;

  return [rgbToHex(primary), rgbToHex(secondary), `rgba(${tertiary[0]}, ${tertiary[1]}, ${tertiary[2]}, 0.25)`];
}
