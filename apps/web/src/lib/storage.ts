import {
  ALBUM_PHOTO_COMPRESSION_STEPS,
  ALBUM_PHOTO_HARD_MAX_BYTES,
  ALBUM_PHOTO_TARGET_BYTES,
  computeResizedDimensions,
  estimateBase64ByteLength,
} from '@seichi/shared';

interface DecodedImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}

async function decodeImageForCanvas(file: File): Promise<DecodedImage> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fallback to FileReader + HTMLImageElement below
    }
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('画像の読み込みに失敗しました'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('非対応の画像形式です'));
      img.onload = () => {
        resolve({
          source: img,
          width: img.naturalWidth || img.width,
          height: img.naturalHeight || img.height,
          cleanup: () => {},
        });
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

/**
 * 自分専用の非公開アルバム保存用にクライアント側で画像を段階的に軽量JPEGへ圧縮（目標300KB以下）
 */
export async function compressImageToDataUrl(file: File): Promise<string> {
  const decoded = await decodeImageForCanvas(file);
  const canvas = document.createElement('canvas');
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvasが利用できません');
    }

    let bestDataUrl: string | null = null;
    let bestBytes = Infinity;

    for (const step of ALBUM_PHOTO_COMPRESSION_STEPS) {
      const { width, height } = computeResizedDimensions(
        decoded.width,
        decoded.height,
        step.maxDim,
      );
      canvas.width = width;
      canvas.height = height;
      // 透過PNG/WebPをJPEG化する際に黒背景にならないよう白で塗りつぶす
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(decoded.source, 0, 0, width, height);

      const dataUrl = canvas.toDataURL('image/jpeg', step.quality);
      const byteLength = estimateBase64ByteLength(dataUrl);
      if (byteLength < bestBytes) {
        bestBytes = byteLength;
        bestDataUrl = dataUrl;
      }
      if (byteLength <= ALBUM_PHOTO_TARGET_BYTES) {
        return dataUrl;
      }
    }

    if (bestDataUrl && bestBytes <= ALBUM_PHOTO_HARD_MAX_BYTES) {
      return bestDataUrl;
    }
    throw new Error('画像サイズが大きすぎるため圧縮できませんでした');
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    decoded.cleanup();
  }
}
