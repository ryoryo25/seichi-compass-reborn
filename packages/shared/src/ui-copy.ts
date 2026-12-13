import type {
  MaskLevel,
  NotificationMode,
  TagVisibility,
  VisitStatus,
} from './schemas.ts';

export const ARRIVAL_RADIUS_PRESETS: ReadonlyArray<{
  value: number;
  label: string;
  shortLabel: string;
}> = [
  { value: 30, label: '30m（ピンポイント・店舗前）', shortLabel: '30m' },
  { value: 40, label: '40m（標準）', shortLabel: '40m' },
  { value: 70, label: '70m（公園・神社・駅）', shortLabel: '70m' },
  { value: 120, label: '120m（ドーム・スタジアム）', shortLabel: '120m' },
];

export const MASK_LEVEL_OPTIONS: ReadonlyArray<{
  value: MaskLevel;
  label: string;
  shortLabel: string;
}> = [
  { value: 'easy', label: 'イージー（約30%伏字・推理しやすい）', shortLabel: 'イージー（約30%伏字）' },
  { value: 'normal', label: 'ノーマル（約55%伏字・おすすめ）', shortLabel: 'ノーマル（約55%伏字）' },
  { value: 'hard', label: 'ハード（約80%伏字・ほぼ1〜2文字のみ）', shortLabel: 'ハード（約80%伏字）' },
  { value: 'full', label: 'ノーヒント（100%完全伏字）', shortLabel: 'ノーヒント（完全伏字）' },
];

export const TAG_VISIBILITY_OPTIONS: ReadonlyArray<{
  value: TagVisibility;
  label: string;
  shortLabel: string;
}> = [
  { value: 'all', label: 'すべて表示（媒体＋メンバー＋ハッシュタグ）', shortLabel: 'すべて表示' },
  { value: 'member_and_media', label: 'メンバー＋媒体のみ', shortLabel: 'メンバー＋媒体' },
  { value: 'media_only', label: '媒体カテゴリ（#MV 等）のみ', shortLabel: '媒体のみ' },
  { value: 'none', label: 'ヒントなし（着くまで秘密）', shortLabel: 'ヒントなし' },
];

export const NOTIFICATION_MODE_OPTIONS: ReadonlyArray<{
  value: NotificationMode;
  label: string;
}> = [
  { value: 'power_save', label: '🔋 省電力エリア通知' },
  { value: 'out_and_about', label: '🚶 お出かけ中モード（高感度）' },
  { value: 'off', label: '🔕 通知オフ' },
];

export const NOTIFICATION_RADIUS_OPTIONS: ReadonlyArray<{
  value: number;
  label: string;
}> = [
  { value: 150, label: '半径 150m 以内' },
  { value: 300, label: '半径 300m 以内（標準）' },
  { value: 500, label: '半径 500m 以内' },
  { value: 1000, label: '半径 1km 以内' },
];

export const NOTIFICATION_COOLDOWN_OPTIONS: ReadonlyArray<{
  value: number;
  label: string;
}> = [
  { value: 6, label: '6時間空ける' },
  { value: 24, label: '24時間空ける（標準）' },
  { value: 72, label: '3日間空ける' },
];

export const ALBUM_COPY = {
  title: '巡礼アルバム',
  notice:
    '※ 自分専用の非公開アルバムです。写真とメモはクラウドに保存され、他のユーザーには公開されません。',
  photoSaved: '巡礼アルバムに写真を保存しました！',
  memoSaved: '非公開メモを保存しました！',
  memoUpdated: '非公開メモを更新しました！',
  memoDeleted: '非公開メモを削除しました',
  memoSaveButton: '非公開メモを保存',
  memoUpdateButton: '非公開メモを更新',
  memoSavingButton: '保存中...',
  memoUpdatingButton: '更新中...',
} as const;

export function hasSavedPrivateMemo(memo?: string | null): boolean {
  return Boolean(memo && memo.trim().length > 0);
}

export function canSubmitPrivateMemo(
  draft: string,
  saved?: string | null,
): boolean {
  const trimmedDraft = draft.trim();
  const trimmedSaved = (saved ?? '').trim();
  if (!trimmedSaved && !trimmedDraft) return false;
  return trimmedDraft !== trimmedSaved;
}

export function getVisitStatusBadge(
  visitStatus: VisitStatus,
  selfDiscovered = false,
): { text: string; bg: string; fg: string } {
  if (visitStatus === 'visited') {
    return selfDiscovered
      ? { text: '✨ 自力発見', bg: '#dcfce7', fg: '#166534' }
      : { text: '✅ 訪問済', bg: '#e0f2fe', fg: '#075985' };
  }
  if (visitStatus === 'give_up') {
    return { text: '🏳️ ギブアップ閲覧', bg: '#fef3c7', fg: '#92400e' };
  }
  return { text: '🔒 未発見', bg: '#f1f5f9', fg: '#475569' };
}

export type CompassProximityTier = 'arrived' | 'hot' | 'warm' | 'far';

export interface CompassProximityFeedback {
  tier: CompassProximityTier;
  pulseIntervalMs: number;
  accentColor: string;
  signalStrength: 1 | 2 | 3 | 4;
  message: string;
}

/**
 * 目的地までの残り距離と到着判定半径から、レーダー波紋の周期・色・信号強度を算出する
 */
export function getCompassProximityTier(
  distanceMeters: number,
  arrivalRadiusMeters: number,
): CompassProximityFeedback {
  if (distanceMeters <= arrivalRadiusMeters) {
    return {
      tier: 'arrived',
      pulseIntervalMs: 900,
      accentColor: '#10b981',
      signalStrength: 4,
      message: '🎉 到着圏内！聖地が反応しています',
    };
  }
  const hotThreshold = Math.max(arrivalRadiusMeters * 2.5, 120);
  if (distanceMeters <= hotThreshold) {
    return {
      tier: 'hot',
      pulseIntervalMs: 1100,
      accentColor: '#f59e0b',
      signalStrength: 3,
      message: '🔥 すぐ近くです！レーダーが強反応中',
    };
  }
  if (distanceMeters <= 350) {
    return {
      tier: 'warm',
      pulseIntervalMs: 1600,
      accentColor: '#0284c7',
      signalStrength: 2,
      message: '📡 接近中！針の方向へ進みましょう',
    };
  }
  return {
    tier: 'far',
    pulseIntervalMs: 2400,
    accentColor: '#38bdf8',
    signalStrength: 1,
    message: '🧭 探索中…針が指す方角へ',
  };
}
