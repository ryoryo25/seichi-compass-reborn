'use client';

import {
  formatDistance,
  getCompassProximityTier,
  MEDIA_CATEGORY_META,
  type MaskedSpotSummary,
} from '@seichi/shared';
import {
  ArrowLeft,
  Compass,
  ExternalLink,
  Flag,
  Footprints,
  Smartphone,
  Sparkles,
} from 'lucide-react';
import { type CSSProperties, useEffect, useState } from 'react';

function bearingToJapaneseDirection(deg: number): string {
  const dirs = ['北', '北東', '東', '南東', '南', '南西', '西', '北西'] as const;
  const idx = Math.round((deg % 360) / 45) % 8;
  return dirs[idx] ?? '北';
}

export interface CompassViewProps {
  spot: MaskedSpotSummary;
  deviceHeadingDeg: number;
  devicePitchDeg?: number;
  isDemoMode: boolean;
  hasLocationFix?: boolean;
  gpsError?: string | null;
  isUnlocking: boolean;
  needsCompassPermission?: boolean;
  errorMessage?: string | null;
  onBack: () => void;
  onRetryGps?: () => void;
  onRequestCompassPermission?: () => void;
  onDemoApproach: () => void;
  onArriveUnlock: () => void;
  onGiveUpUnlock: () => void;
}

const DIAL_TICKS = Array.from({ length: 36 }, (_, i) => i * 10);

export function CompassView({
  spot,
  deviceHeadingDeg,
  devicePitchDeg = 0,
  isDemoMode,
  hasLocationFix = true,
  gpsError,
  isUnlocking,
  needsCompassPermission = false,
  errorMessage,
  onBack,
  onRetryGps,
  onRequestCompassPermission,
  onDemoApproach,
  onArriveUnlock,
  onGiveUpUnlock,
}: CompassViewProps) {
  const isAlreadyVisited = spot.visitStatus === 'visited';
  const canArrive = hasLocationFix && spot.distanceMeters <= spot.arrivalRadiusMeters;
  const canPrimaryAction = isAlreadyVisited || canArrive;
  const proximity = hasLocationFix
    ? getCompassProximityTier(spot.distanceMeters, spot.arrivalRadiusMeters)
    : {
        tier: 'far' as const,
        accentColor: '#64748b',
        pulseIntervalMs: 2600,
        signalStrength: 0,
        message: '📡 現在地GPSを測定中...',
      };
  const directionText = bearingToJapaneseDirection(spot.bearingDeg);

  // 359°↔0° やスポット切替時も逆回転しない連続回転角を維持
  const [smoothAngle, setSmoothAngle] = useState(
    () => (spot.bearingDeg - deviceHeadingDeg + 360) % 360,
  );
  const [smoothHeading, setSmoothHeading] = useState(deviceHeadingDeg);

  useEffect(() => {
    const target = (spot.bearingDeg - deviceHeadingDeg + 360) % 360;
    setSmoothAngle((prev) => {
      const prevMod = ((prev % 360) + 360) % 360;
      let diff = target - prevMod;
      if (diff > 180) diff -= 360;
      if (diff < -180) diff += 360;
      return prev + diff;
    });
  }, [spot.bearingDeg, deviceHeadingDeg]);

  useEffect(() => {
    setSmoothHeading((prev) => {
      const prevMod = ((prev % 360) + 360) % 360;
      let diff = deviceHeadingDeg - prevMod;
      if (diff > 180) diff -= 360;
      if (diff < -180) diff += 360;
      return prev + diff;
    });
  }, [deviceHeadingDeg]);

  const clampedPitchDeg = Math.max(-75, Math.min(75, devicePitchDeg));
  const pitchRad = (clampedPitchDeg * Math.PI) / 180;
  const needleScaleY = 0.3 * (1 - Math.min(1, Math.abs(pitchRad))) + 0.5;

  const nativeDeepLink = `seichicompass://compass/${encodeURIComponent(spot.id)}`;
  const appDownloadUrl = process.env.NEXT_PUBLIC_APP_DOWNLOAD_URL;
  const appStoreUrl = process.env.NEXT_PUBLIC_APP_STORE_URL;
  const playStoreUrl = process.env.NEXT_PUBLIC_PLAY_STORE_URL;

  const radarRingStyle = {
    '--radar-duration': `${proximity.pulseIntervalMs}ms`,
    borderColor: proximity.accentColor,
  } as CSSProperties;

  return (
    <div className="bg-white rounded-3xl border border-sky-100 shadow-sm p-5 sm:p-7 max-w-xl mx-auto">
      <div className="flex items-center justify-between mb-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-sky-700 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          周辺の聖地一覧へ戻る
        </button>
        <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-sky-50 text-sky-700 border border-sky-200">
          {spot.prefecture}・到着判定 {spot.arrivalRadiusMeters}m圏内
        </span>
      </div>

      {/* 虫食いタイトル & 残り距離 */}
      <div className="text-center space-y-2 mb-4">
        <p className="text-xs font-bold tracking-wider text-sky-600 uppercase">
          聖地へ行こう！
        </p>
        <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-wide">
          {spot.displayTitle}
        </h2>
        <div className="flex items-baseline justify-center gap-2 pt-1">
          <span
            className="text-4xl sm:text-5xl font-black tabular-nums transition-colors duration-300"
            style={{ color: proximity.accentColor }}
          >
            {hasLocationFix ? formatDistance(spot.distanceMeters) : '測定中...'}
          </span>
          <span className="text-sm font-semibold text-slate-500">
            {hasLocationFix
              ? `（真${directionText} ${Math.round(spot.bearingDeg)}°）`
              : '（現在地を取得しています）'}
          </span>
        </div>

        {/* レーダー反応インジケーター */}
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-slate-50 border border-slate-200">
          <div className="flex items-end gap-0.5 h-3.5" aria-hidden="true">
            {[1, 2, 3, 4].map((bar) => (
              <span
                key={bar}
                className="w-1 rounded-full transition-all duration-300"
                style={{
                  height: `${bar * 3 + 2}px`,
                  backgroundColor:
                    bar <= proximity.signalStrength
                      ? proximity.accentColor
                      : '#cbd5e1',
                }}
              />
            ))}
          </div>
          <span
            className="text-xs font-extrabold"
            style={{ color: proximity.accentColor }}
          >
            {proximity.message}
          </span>
        </div>

        {/* 事前ヒントタグ */}
        <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1">
          {spot.visibleMediaCategories.map((cat) => (
            <span
              key={cat}
              className="text-xs font-bold px-2.5 py-0.5 rounded-full text-white"
              style={{ backgroundColor: MEDIA_CATEGORY_META[cat].color }}
            >
              #{MEDIA_CATEGORY_META[cat].shortLabel}
            </span>
          ))}
          {spot.visibleMembers.slice(0, 5).map((m) => (
            <span
              key={m}
              className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-sky-50 text-sky-800 border border-sky-200"
            >
              #{m}
            </span>
          ))}
          {spot.visibleHashtags.slice(0, 3).map((tag) => (
            <span
              key={tag}
              className="text-xs px-2 py-0.5 rounded-full bg-slate-100 text-slate-700"
            >
              #{tag}
            </span>
          ))}
        </div>
      </div>

      {/* コンパスダイヤル（レーダー波紋アニメーション＋精巧SVGコンパス針） */}
      <div
        className="relative w-64 h-64 sm:w-72 sm:h-72 mx-auto my-7 flex items-center justify-center"
        style={{ perspective: '600px' }}
      >
        {/* 2重レーダー波紋リング（GPS確定後のみ演出） */}
        {hasLocationFix && (
          <>
            <span
              className="absolute inset-0 rounded-full border-2 pointer-events-none animate-radar-ping"
              style={radarRingStyle}
            />
            <span
              className="absolute inset-0 rounded-full border-2 pointer-events-none animate-radar-ping"
              style={{
                ...radarRingStyle,
                animationDelay: `${Math.round(proximity.pulseIntervalMs / 2)}ms`,
              }}
            />
          </>
        )}

        {/* 外枠ダイヤル */}
        <div
          className={`absolute inset-0 rounded-full border-4 transition-colors duration-500 ${
            !hasLocationFix
              ? 'border-slate-200 bg-slate-50/70 shadow-inner'
              : canArrive
                ? 'border-emerald-400 bg-emerald-50/50 animate-arrived-glow'
                : proximity.tier === 'hot'
                  ? 'border-amber-300 bg-amber-50/30 shadow-[0_0_28px_rgba(245,158,11,0.22)]'
                  : 'border-sky-200 bg-gradient-to-b from-sky-50/70 to-white shadow-inner'
          }`}
        />

        {/* 方位目盛りリング（端末向きで回転） */}
        <div
          className="absolute inset-2 rounded-full transition-transform duration-150 ease-out"
          style={{ transform: `rotate(${-smoothHeading}deg)` }}
        >
          <svg viewBox="0 0 200 200" className="w-full h-full">
            <circle
              cx="100"
              cy="100"
              r="90"
              fill="none"
              stroke="#bae6fd"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
            {DIAL_TICKS.map((deg) => {
              const isCardinal = deg % 90 === 0;
              const isMajor = deg % 30 === 0;
              const rOuter = 90;
              const rInner = isCardinal ? 79 : isMajor ? 82 : 85;
              const rad = ((deg - 90) * Math.PI) / 180;
              const x1 = 100 + rInner * Math.cos(rad);
              const y1 = 100 + rInner * Math.sin(rad);
              const x2 = 100 + rOuter * Math.cos(rad);
              const y2 = 100 + rOuter * Math.sin(rad);
              return (
                <line
                  key={deg}
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={
                    deg === 0
                      ? '#ef4444'
                      : isCardinal
                        ? '#0284c7'
                        : isMajor
                          ? '#64748b'
                          : '#cbd5e1'
                  }
                  strokeWidth={isCardinal ? 2.2 : isMajor ? 1.4 : 0.9}
                  strokeLinecap="round"
                />
              );
            })}
            <text
              x="100"
              y="22"
              textAnchor="middle"
              fill="#ef4444"
              fontSize="12"
              fontWeight="900"
            >
              N
            </text>
            <text
              x="181"
              y="104"
              textAnchor="middle"
              fill="#64748b"
              fontSize="10"
              fontWeight="800"
            >
              E
            </text>
            <text
              x="100"
              y="186"
              textAnchor="middle"
              fill="#64748b"
              fontSize="10"
              fontWeight="800"
            >
              S
            </text>
            <text
              x="19"
              y="104"
              textAnchor="middle"
              fill="#64748b"
              fontSize="10"
              fontWeight="800"
            >
              W
            </text>
          </svg>
        </div>

        {/* 精巧SVGコンパス針（赤・シルバー立体ツートン＋ゴールドピボット） */}
        <div
          className="relative w-48 h-48 flex items-center justify-center transition-transform duration-150 ease-out"
          style={{
            transform: `rotateX(${-clampedPitchDeg}deg) rotate(${smoothAngle}deg) scaleY(${needleScaleY})`,
          }}
        >
          <svg
            viewBox="0 0 120 180"
            className="w-28 h-44 drop-shadow-[0_6px_12px_rgba(15,23,42,0.22)] select-none pointer-events-none"
          >
            <defs>
              <linearGradient id="webNeedleNorthLeft" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#ef4444" />
                <stop offset="100%" stopColor="#dc2626" />
              </linearGradient>
              <linearGradient id="webNeedleNorthRight" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#f87171" />
                <stop offset="100%" stopColor="#b91c1c" />
              </linearGradient>
              <linearGradient id="webNeedleSouthLeft" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#f8fafc" />
                <stop offset="100%" stopColor="#cbd5e1" />
              </linearGradient>
              <linearGradient id="webNeedleSouthRight" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#e2e8f0" />
                <stop offset="100%" stopColor="#94a3b8" />
              </linearGradient>
            </defs>
            {/* 目的地側（北/上・赤ツートン） */}
            <polygon points="60,8 36,90 60,90" fill="url(#webNeedleNorthLeft)" />
            <polygon points="60,8 84,90 60,90" fill="url(#webNeedleNorthRight)" />
            {/* 反対側（南/下・シルバーツートン） */}
            <polygon points="60,172 36,90 60,90" fill="url(#webNeedleSouthLeft)" />
            <polygon points="60,172 84,90 60,90" fill="url(#webNeedleSouthRight)" />
            {/* 外枠ライン */}
            <polygon
              points="60,8 84,90 60,172 36,90"
              fill="none"
              stroke="#0f172a"
              strokeOpacity="0.18"
              strokeWidth="1.5"
            />
            {/* 中央ゴールドピボット */}
            <circle cx="60" cy="90" r="10" fill="#0f172a" opacity="0.2" />
            <circle cx="60" cy="90" r="8.5" fill="#fbbf24" stroke="#ffffff" strokeWidth="2" />
            <circle cx="60" cy="90" r="3" fill="#0f172a" />
          </svg>
        </div>
      </div>

      {/* 聖地まで距離表示 */}
      <div className="text-center mb-5">
        <p className="text-xl font-black text-slate-900">聖地まで</p>
        <p className="text-3xl sm:text-4xl font-black text-sky-900 tabular-nums mt-0.5">
          {hasLocationFix
            ? `${Math.round(spot.distanceMeters).toLocaleString()} m`
            : '--- m'}
        </p>
      </div>

      {needsCompassPermission && !isDemoMode && (
        <div className="mb-4 text-center">
          <button
            type="button"
            onClick={onRequestCompassPermission}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-extrabold shadow-xs cursor-pointer"
          >
            <Compass className="w-4 h-4" />
            端末の方位センサー（電子コンパス）を有効にする
          </button>
        </div>
      )}

      {!hasLocationFix ? (
        <div
          className={`mb-4 p-3 rounded-2xl border text-center text-xs font-bold space-y-2 ${
            gpsError
              ? 'bg-amber-50 border-amber-200 text-amber-900'
              : 'bg-sky-50 border-sky-200 text-sky-900'
          }`}
        >
          <p>
            {gpsError ??
              '📡 現在地GPSを取得中です（ブラウザの位置情報アクセスを許可してください）'}
          </p>
          {gpsError && onRetryGps && (
            <button
              type="button"
              onClick={onRetryGps}
              className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-extrabold cursor-pointer"
            >
              現在地を再取得
            </button>
          )}
        </div>
      ) : canArrive ? (
        <div className="mb-4 p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-center text-sm font-bold">
          🎉 聖地の到着圏内（{spot.arrivalRadiusMeters}m以内）に入りました！
        </div>
      ) : (
        <p className="text-center text-xs text-slate-500 mb-4">
          赤い針が真上を指す方向へ進んでください。残り {spot.arrivalRadiusMeters}m 以内に入ると発見ボタンが解禁されます。
        </p>
      )}

      {errorMessage && (
        <div className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold text-center">
          {errorMessage}
        </div>
      )}

      {/* アクションボタン群 */}
      <div className="space-y-3">
        <button
          type="button"
          disabled={!canPrimaryAction || isUnlocking}
          onClick={onArriveUnlock}
          className={`w-full py-3.5 px-5 rounded-2xl font-extrabold text-base flex items-center justify-center gap-2 transition-all ${
            canPrimaryAction
              ? 'bg-gradient-to-r from-sky-500 to-indigo-600 text-white shadow-lg hover:opacity-95 cursor-pointer'
              : 'bg-slate-100 text-slate-400 cursor-not-allowed'
          }`}
        >
          <Sparkles className="w-5 h-5" />
          {spot.visitStatus === 'visited'
            ? '聖地の詳細を見る'
            : spot.visitStatus === 'give_up'
              ? '聖地を発見！（訪問達成へ昇格）'
              : '聖地を発見！（達成登録）'}
        </button>

        {isDemoMode && !canArrive && !isAlreadyVisited && (
          <button
            type="button"
            onClick={onDemoApproach}
            className="w-full py-2.5 px-4 rounded-xl bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Footprints className="w-4 h-4" />
            デモ移動：この聖地の近く（到着圏内）まで歩いて近づく
          </button>
        )}

        {!spot.isUnlocked && (
          <div className="pt-1 text-center">
            <button
              type="button"
              disabled={isUnlocking}
              onClick={() => {
                if (
                  window.confirm(
                    '現在地から離れていても正解・元ネタ詳細を閲覧できます（訪問実績バッジは付与されませんが、後日現地へ行けば訪問達成に昇格できます）。開きますか？',
                  )
                ) {
                  onGiveUpUnlock();
                }
              }}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800 underline underline-offset-4 cursor-pointer"
            >
              <Flag className="w-3.5 h-3.5" />
              どうしても近づけないのでギブアップして詳細を見る（達成バッジなし）
            </button>
          </div>
        )}
      </div>

      {/* アプリ版への誘導バナー（#16） */}
      <div className="mt-6 rounded-2xl bg-sky-50/80 border border-sky-200 p-4 space-y-2.5">
        <div className="flex items-start gap-2.5">
          <Smartphone className="w-5 h-5 text-sky-600 shrink-0 mt-0.5" />
          <div className="text-xs text-slate-700 leading-relaxed">
            <p className="font-extrabold text-sky-950">
              より安定したコンパス探索はアプリ版がおすすめです
            </p>
            <p className="mt-0.5 text-slate-600">
              ブラウザ版は端末やOSの制限により方位センサーの精度が不安定になる場合があります。ネイティブアプリ版では磁気センサーとバックグラウンド通知が安定して動作します。
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <a
            href={nativeDeepLink}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-extrabold shadow-2xs"
          >
            <Compass className="w-3.5 h-3.5" />
            アプリで開く
          </a>
          {appDownloadUrl && (
            <a
              href={appDownloadUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-white border border-sky-200 text-sky-800 text-xs font-bold hover:bg-sky-50"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              アプリを入手
            </a>
          )}
          {appStoreUrl && (
            <a
              href={appStoreUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-white border border-sky-200 text-sky-800 text-xs font-bold hover:bg-sky-50"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              App Store
            </a>
          )}
          {playStoreUrl && (
            <a
              href={playStoreUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-white border border-sky-200 text-sky-800 text-xs font-bold hover:bg-sky-50"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Google Play
            </a>
          )}
        </div>
      </div>
    </div>
  );
}
