'use client';

import {
  type ExplorerSettings,
  HINATAZAKA_MEMBERS,
  MASK_LEVEL_OPTIONS,
  type MaskLevel,
  maskSpotTitle,
  NOTIFICATION_COOLDOWN_OPTIONS,
  NOTIFICATION_MODE_OPTIONS,
  NOTIFICATION_RADIUS_OPTIONS,
  type NotificationMode,
  TAG_VISIBILITY_OPTIONS,
  type TagVisibility,
} from '@seichi/shared';
import { ArrowLeft, Bell, Eye, Lock, Sliders } from 'lucide-react';
import { useEffect, useState } from 'react';

export interface SettingsPanelProps {
  settings: ExplorerSettings;
  onUpdateSettings: (next: ExplorerSettings) => void;
  onBack: () => void;
}

export function SettingsPanel({
  settings,
  onUpdateSettings,
  onBack,
}: SettingsPanelProps) {
  const [nicknameDraft, setNicknameDraft] = useState(settings.nickname);

  useEffect(() => {
    setNicknameDraft(settings.nickname);
  }, [settings.nickname]);

  const commitNickname = () => {
    const trimmed = nicknameDraft.trim();
    if (!trimmed) {
      setNicknameDraft(settings.nickname);
      return;
    }
    if (trimmed !== settings.nickname) {
      onUpdateSettings({ ...settings, nickname: trimmed });
    }
  };

  const previewTitle = maskSpotTitle(
    'spot_demo_catstreet',
    'キャットストリート',
    settings.maskLevel,
  );

  const toggleNotifyMember = (name: string) => {
    const exists = settings.notificationMembers.includes(name);
    const nextMembers = exists
      ? settings.notificationMembers.filter((m) => m !== name)
      : [...settings.notificationMembers, name];
    onUpdateSettings({ ...settings, notificationMembers: nextMembers });
  };

  return (
    <div className="space-y-6 max-w-3xl mx-auto">
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-600 hover:text-sky-700 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          戻る
        </button>
        <h2 className="text-lg font-black text-slate-900">設定</h2>
        <span className="w-12" />
      </div>

      {/* 探索難易度・プロフィール設定 */}
      <section className="bg-white rounded-3xl border border-sky-100 shadow-sm p-6 space-y-5">
        <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
          <Sliders className="w-5 h-5 text-sky-600" />
          探索難易度・プロフィール設定
        </h3>

        <div className="rounded-2xl bg-sky-50 border border-sky-200 p-3.5 flex items-center justify-between">
          <span className="text-xs font-bold text-sky-900">
            虫食い表示プレビュー（例：キャットストリート）
          </span>
          <span className="text-base font-black text-sky-700 tracking-wide">
            {previewTitle}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-extrabold text-slate-700">
              聖地タイトルの伏せ字レベル
            </label>
            <select
              value={settings.maskLevel}
              onChange={(e) =>
                onUpdateSettings({
                  ...settings,
                  maskLevel: e.target.value as MaskLevel,
                })
              }
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs bg-white font-semibold"
            >
              {MASK_LEVEL_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-extrabold text-slate-700">
              未発見時のタグヒント表示
            </label>
            <select
              value={settings.tagVisibility}
              onChange={(e) =>
                onUpdateSettings({
                  ...settings,
                  tagVisibility: e.target.value as TagVisibility,
                })
              }
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs bg-white font-semibold"
            >
              {TAG_VISIBILITY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1 items-end">
          <div className="space-y-1.5">
            <label className="block text-xs font-extrabold text-slate-700">
              表示ニックネーム
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                maxLength={30}
                value={nicknameDraft}
                onChange={(e) => setNicknameDraft(e.target.value)}
                onBlur={commitNickname}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitNickname();
                  }
                }}
                className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-xs"
              />
              {nicknameDraft.trim() !== settings.nickname &&
                nicknameDraft.trim().length > 0 && (
                  <button
                    type="button"
                    onClick={commitNickname}
                    className="px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold cursor-pointer"
                  >
                    保存
                  </button>
                )}
            </div>
          </div>

          <label className="inline-flex items-center gap-2 bg-slate-50 border border-slate-200 px-3.5 py-2.5 rounded-xl text-xs font-bold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.publicProfileStats}
              onChange={(e) =>
                onUpdateSettings({
                  ...settings,
                  publicProfileStats: e.target.checked,
                })
              }
              className="rounded"
            />
            {settings.publicProfileStats ? (
              <span className="inline-flex items-center gap-1 text-sky-800">
                <Eye className="w-3.5 h-3.5" /> 公開プロフィールで訪問数を公開中
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-slate-600">
                <Lock className="w-3.5 h-3.5" /> 公開プロフィールを非公開
              </span>
            )}
          </label>
        </div>
      </section>

      {/* 接近通知設定 */}
      <section className="bg-white rounded-3xl border border-sky-100 shadow-sm p-6 space-y-4">
        <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
          <Bell className="w-5 h-5 text-sky-600" />
          接近通知設定
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-extrabold text-slate-700">
              監視モード
            </label>
            <select
              value={settings.notificationMode}
              onChange={(e) =>
                onUpdateSettings({
                  ...settings,
                  notificationMode: e.target.value as NotificationMode,
                })
              }
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs bg-white font-semibold"
            >
              {NOTIFICATION_MODE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-extrabold text-slate-700">
              通知する距離
            </label>
            <select
              value={settings.notificationRadiusMeters}
              onChange={(e) =>
                onUpdateSettings({
                  ...settings,
                  notificationRadiusMeters: Number(e.target.value),
                })
              }
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs bg-white font-semibold"
            >
              {NOTIFICATION_RADIUS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-extrabold text-slate-700">
              同一聖地の再通知防止
            </label>
            <select
              value={settings.notificationCooldownHours}
              onChange={(e) =>
                onUpdateSettings({
                  ...settings,
                  notificationCooldownHours: Number(e.target.value),
                })
              }
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs bg-white font-semibold"
            >
              {NOTIFICATION_COOLDOWN_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="space-y-2">
          <label className="block text-xs font-extrabold text-slate-700">
            通知対象の推しメン絞り込み（未選択時は全メンバー対象）
          </label>
          <div className="max-h-28 overflow-y-auto rounded-2xl border border-slate-200 p-2.5 flex flex-wrap gap-1.5 bg-slate-50/50">
            {HINATAZAKA_MEMBERS.map((m) => {
              const active = settings.notificationMembers.includes(m.name);
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => toggleNotifyMember(m.name)}
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold cursor-pointer ${
                    active
                      ? 'bg-sky-600 text-white'
                      : 'bg-white text-slate-600 border border-slate-200'
                  }`}
                >
                  {m.name}
                </button>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}
