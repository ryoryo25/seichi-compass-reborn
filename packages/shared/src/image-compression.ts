export const ALBUM_PHOTO_TARGET_BYTES = 300 * 1024;
export const ALBUM_PHOTO_HARD_MAX_BYTES = 1_500 * 1024;

export const ALBUM_PHOTO_COMPRESSION_STEPS = [
  { maxDim: 960, quality: 0.72 },
  { maxDim: 840, quality: 0.62 },
  { maxDim: 720, quality: 0.52 },
  { maxDim: 600, quality: 0.45 },
] as const;

export function estimateBase64ByteLength(base64OrDataUrl: string): number {
  const commaIdx = base64OrDataUrl.indexOf(',');
  const raw = commaIdx >= 0 ? base64OrDataUrl.slice(commaIdx + 1) : base64OrDataUrl;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return 0;
  let padding = 0;
  if (trimmed.endsWith('==')) padding = 2;
  else if (trimmed.endsWith('=')) padding = 1;
  return Math.max(0, Math.floor((trimmed.length * 3) / 4) - padding);
}

export function computeResizedDimensions(
  width: number,
  height: number,
  maxDim: number,
): { width: number; height: number } {
  if (width <= 0 || height <= 0 || maxDim <= 0) {
    return { width: Math.max(1, width), height: Math.max(1, height) };
  }
  if (width <= maxDim && height <= maxDim) {
    return { width: Math.round(width), height: Math.round(height) };
  }
  if (width >= height) {
    return {
      width: maxDim,
      height: Math.max(1, Math.round((height * maxDim) / width)),
    };
  }
  return {
    width: Math.max(1, Math.round((width * maxDim) / height)),
    height: maxDim,
  };
}
