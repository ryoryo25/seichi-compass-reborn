'use client';

import type { AuthUser } from '@seichi/shared';
import { Sparkles, X } from 'lucide-react';

export interface AuthModalProps {
  currentUser: AuthUser | null;
  oauthProviders: {
    twitter: boolean;
    google: boolean;
    apple: boolean;
  };
  onClose: () => void;
}

export function AuthModal({
  currentUser,
  oauthProviders,
  onClose,
}: AuthModalProps) {
  const hasAnyProvider =
    oauthProviders.google || oauthProviders.twitter || oauthProviders.apple;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white w-full max-w-md rounded-3xl shadow-2xl border border-sky-100 overflow-hidden">
        <div className="px-6 py-4 bg-gradient-to-r from-sky-500 to-indigo-600 text-white flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5" />
            <h2 className="text-base font-black">アカウント連携・ログイン</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="p-1.5 rounded-full bg-white/20 hover:bg-white/30 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {currentUser?.isAnonymous && (
            <div className="rounded-2xl bg-sky-50 border border-sky-200 p-3.5 text-xs text-sky-900 leading-relaxed">
              💡 <strong>ゲストデータの自動引き継ぎに対応！</strong>
              <br />
              現在ゲスト利用中の訪問達成バッジ・巡礼アルバムの写真は、ログインすると自動的にアカウントへ統合され、Web版とアプリ版の両方で同じデータを利用できます。
            </div>
          )}

          {hasAnyProvider ? (
            <div className="space-y-2.5">
              {oauthProviders.google && (
                <a
                  href="/api/auth/oauth-start/google"
                  className="w-full py-3 px-4 rounded-2xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-sm font-extrabold flex items-center justify-center gap-2.5 shadow-2xs transition"
                >
                  <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-sky-50 text-sky-700 font-black text-xs">
                    G
                  </span>
                  Google でログイン / 登録
                </a>
              )}
              {oauthProviders.twitter && (
                <a
                  href="/api/auth/oauth-start/twitter"
                  className="w-full py-3 px-4 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-extrabold flex items-center justify-center gap-2 transition"
                >
                  𝕏（Twitter）でログイン
                </a>
              )}
              {oauthProviders.apple && (
                <a
                  href="/api/auth/oauth-start/apple"
                  className="w-full py-3 px-4 rounded-2xl bg-black hover:bg-slate-900 text-white text-sm font-extrabold flex items-center justify-center gap-2 transition"
                >
                  Apple でサインイン
                </a>
              )}
              <p className="text-[11px] text-center text-slate-400 pt-1">
                パスワード管理不要で、Web版とモバイルアプリ版で同じアカウントを使えます。
              </p>
            </div>
          ) : (
            <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 text-xs text-slate-600 leading-relaxed text-center">
              現在この環境では外部OAuthプロバイダが設定されていません。
              <br />
              ゲスト探索モードのまま引き続き全機能をお試しいただけます。
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
