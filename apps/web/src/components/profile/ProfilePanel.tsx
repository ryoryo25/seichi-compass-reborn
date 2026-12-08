'use client';

import {
  ALBUM_COPY,
  type AuthUser,
  type ExplorerSettings,
  getVisitStatusBadge,
  type VisitRecord,
} from '@seichi/shared';
import {
  Award,
  Camera,
  ExternalLink,
  LogOut,
  MapPin,
  Settings,
  Trophy,
  UserPlus,
} from 'lucide-react';

export interface ProfilePanelProps {
  currentUser: AuthUser | null;
  settings: ExplorerSettings;
  visitBook: Record<string, VisitRecord>;
  totalSpotsCount: number;
  onOpenSettings: () => void;
  onOpenVisitedSpot: (spotId: string) => void;
  onOpenAuthModal: () => void;
  onSignOut: () => void;
}

export function ProfilePanel({
  currentUser,
  settings,
  visitBook,
  totalSpotsCount,
  onOpenSettings,
  onOpenVisitedSpot,
  onOpenAuthModal,
  onSignOut,
}: ProfilePanelProps) {
  const entries = Object.values(visitBook).sort((a, b) =>
    b.visitedAt.localeCompare(a.visitedAt),
  );
  const visitedEntries = entries.filter((e) => e.status === 'visited');
  const selfDiscoveredCount = visitedEntries.filter((e) => e.selfDiscovered).length;
  const prefCount = new Set(visitedEntries.map((e) => e.prefecture)).size;

  return (
    <div className="space-y-7 max-w-3xl mx-auto">
      {/* 巡礼実績サマリ */}
      <section className="bg-gradient-to-br from-sky-500 to-indigo-600 rounded-3xl p-6 text-white shadow-md space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <p className="text-xs font-bold text-sky-100">日向坂46 聖地巡礼実績</p>
              <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-white/20">
                {currentUser?.isAnonymous ? 'ゲスト利用中' : currentUser?.email}
              </span>
            </div>
            <h2 className="text-2xl font-black mt-0.5">{settings.nickname}</h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenSettings}
              className="px-3.5 py-1.5 rounded-full bg-white/20 hover:bg-white/30 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Settings className="w-3.5 h-3.5" />
              設定
            </button>

            {currentUser?.isAnonymous ? (
              <button
                type="button"
                onClick={onOpenAuthModal}
                className="px-3.5 py-1.5 rounded-full bg-white text-sky-700 text-xs font-extrabold inline-flex items-center gap-1 shadow-xs cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" />
                ログイン / 連携
              </button>
            ) : (
              <button
                type="button"
                onClick={onSignOut}
                className="px-3 py-1.5 rounded-full bg-white/15 hover:bg-white/25 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                ログアウト
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3 pt-1">
          <div className="bg-white/15 backdrop-blur rounded-2xl p-3.5">
            <div className="text-xs text-sky-100 flex items-center gap-1">
              <Trophy className="w-3.5 h-3.5" /> 訪問達成
            </div>
            <div className="text-2xl sm:text-3xl font-black mt-1 tabular-nums">
              {visitedEntries.length}
              <span className="text-xs font-normal text-sky-100 ml-1">
                / {totalSpotsCount}
              </span>
            </div>
          </div>

          <div className="bg-white/15 backdrop-blur rounded-2xl p-3.5">
            <div className="text-xs text-sky-100 flex items-center gap-1">
              <Award className="w-3.5 h-3.5" /> 自力発見
            </div>
            <div className="text-2xl sm:text-3xl font-black mt-1 tabular-nums">
              {selfDiscoveredCount}
              <span className="text-xs font-normal text-sky-100 ml-1">ヶ所</span>
            </div>
          </div>

          <div className="bg-white/15 backdrop-blur rounded-2xl p-3.5">
            <div className="text-xs text-sky-100 flex items-center gap-1">
              <MapPin className="w-3.5 h-3.5" /> 制覇都道府県
            </div>
            <div className="text-2xl sm:text-3xl font-black mt-1 tabular-nums">
              {prefCount}
              <span className="text-xs font-normal text-sky-100 ml-1">都道府県</span>
            </div>
          </div>
        </div>

        {currentUser && settings.publicProfileStats && (
          <div className="pt-1">
            <a
              href={`/users/${currentUser.id}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-xs font-bold text-sky-100 hover:text-white underline underline-offset-4"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              公開用の巡礼実績プロフィールページを見る（写真やメモは含まれません）
            </a>
          </div>
        )}
      </section>

      {/* 巡礼アルバム（#4, #11, #12） */}
      <section className="bg-white rounded-3xl border border-sky-100 shadow-sm p-6 space-y-4">
        <div className="space-y-1">
          <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
            <Camera className="w-5 h-5 text-sky-600" />
            {ALBUM_COPY.title}（{entries.length}件）
          </h3>
          <p className="text-[11px] text-slate-500">{ALBUM_COPY.notice}</p>
        </div>

        {entries.length === 0 ? (
          <p className="text-xs text-slate-500 bg-slate-50 rounded-2xl p-4">
            まだ訪問記録がありません。「探索」から聖地を発見して写真やメモを残してみましょう！
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {entries.map((entry) => {
              const badge = getVisitStatusBadge(entry.status, entry.selfDiscovered);
              return (
                <button
                  key={entry.spotId}
                  type="button"
                  onClick={() => onOpenVisitedSpot(entry.spotId)}
                  className="text-left rounded-2xl border border-slate-200 hover:border-sky-300 p-3 flex gap-3 bg-slate-50/50 transition cursor-pointer"
                >
                  {entry.hasPrivatePhoto ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={`/api/me/visits/${entry.spotId}/photo?v=${encodeURIComponent(
                        entry.privatePhotoVersion ?? entry.visitedAt,
                      )}`}
                      alt={entry.spotTitle}
                      className="w-16 h-16 rounded-xl object-cover shrink-0 border border-slate-200"
                    />
                  ) : (
                    <div className="w-16 h-16 rounded-xl bg-sky-100 text-sky-600 flex items-center justify-center shrink-0 text-xs font-bold">
                      No Photo
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="text-[10px] font-extrabold px-2 py-0.5 rounded-full"
                        style={{ backgroundColor: badge.bg, color: badge.fg }}
                      >
                        {badge.text}
                      </span>
                      <span className="text-[11px] text-slate-400">
                        {entry.prefecture}
                      </span>
                    </div>
                    <p className="text-sm font-extrabold text-slate-900 truncate mt-0.5">
                      {entry.spotTitle}
                    </p>
                    {entry.privateMemo && (
                      <p className="text-xs text-slate-600 truncate mt-0.5">
                        {entry.privateMemo}
                      </p>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
