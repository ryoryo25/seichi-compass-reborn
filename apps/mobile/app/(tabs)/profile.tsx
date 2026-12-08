import { ALBUM_COPY, getVisitStatusBadge, type VisitRecord } from '@seichi/shared';
import * as Linking from 'expo-linking';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { mobileApi } from '@/api/client.ts';
import { useApp } from '@/context/AppContext.tsx';

function PrivatePhotoThumb({ visit }: { visit: VisitRecord }) {
  const [source, setSource] = useState<{
    uri: string;
    headers?: Record<string, string>;
  } | null>(null);

  useEffect(() => {
    if (!visit.hasPrivatePhoto) {
      setSource(null);
      return;
    }
    const cacheBust = visit.privatePhotoVersion ?? visit.visitedAt;
    void mobileApi
      .getPrivatePhotoImageSource(visit.spotId, cacheBust)
      .then(setSource);
  }, [visit.hasPrivatePhoto, visit.privatePhotoVersion, visit.spotId, visit.visitedAt]);

  if (!visit.hasPrivatePhoto || !source) return null;
  return <Image source={source} style={styles.albumThumb} resizeMode="cover" />;
}

export default function ProfileScreen() {
  const router = useRouter();
  const { meta, user, visits, settings, signInWithOAuth, signOut } = useApp();

  const [oauthBusy, setOauthBusy] = useState(false);

  const visitEntries = Object.values(visits).sort((a, b) =>
    b.visitedAt.localeCompare(a.visitedAt),
  );
  const visitedCount = visitEntries.filter((v) => v.status === 'visited').length;
  const selfDiscoveredCount = visitEntries.filter((v) => v.selfDiscovered).length;
  const prefCount = new Set(
    visitEntries
      .filter((v) => v.status === 'visited')
      .map((v) => v.prefecture),
  ).size;

  const handleOAuthLogin = async (provider: 'google' | 'twitter' | 'apple') => {
    setOauthBusy(true);
    try {
      const res = await signInWithOAuth(provider);
      if (res.ok) {
        Alert.alert(
          '連携完了',
          'ログインが完了しました！ゲスト時の訪問記録・巡礼アルバムも引き継がれています。',
        );
      } else if (!res.cancelled) {
        Alert.alert(
          'ログインエラー',
          res.error ?? 'ログインに失敗しました',
        );
      }
    } catch (err) {
      Alert.alert(
        'ログインエラー',
        err instanceof Error ? err.message : 'ログインに失敗しました',
      );
    } finally {
      setOauthBusy(false);
    }
  };

  const hasAnyOAuthProvider = Boolean(
    meta?.oauthProviders.google ||
      meta?.oauthProviders.twitter ||
      meta?.oauthProviders.apple,
  );
  const webOrigin =
    process.env.EXPO_PUBLIC_WEB_ORIGIN ??
    'https://seichi-compass-reborn.vercel.app';

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {/* アカウント状態カード */}
      <View style={styles.card}>
        <View style={styles.accountRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.userName}>
              {user?.name ?? settings.nickname}{' '}
              {user?.isAnonymous ? '（ゲスト利用中）' : '（連携済）'}
            </Text>
            <Text style={styles.userSub}>
              {user?.isAnonymous
                ? 'アカウント連携するとWeb版とも訪問記録・巡礼アルバムを共有できます'
                : user?.email ?? `ID: ${user?.id}`}
            </Text>
          </View>
          {!user?.isAnonymous && (
            <Pressable
              style={styles.outlineBtn}
              onPress={() => void signOut()}
            >
              <Text style={styles.outlineBtnText}>ログアウト</Text>
            </Pressable>
          )}
        </View>

        {user?.isAnonymous && (
          <View style={styles.oauthBtnStack}>
            {!meta ? (
              <ActivityIndicator size="small" color="#0284c7" />
            ) : hasAnyOAuthProvider ? (
              <>
                {meta.oauthProviders.google && (
                  <Pressable
                    style={[styles.googleBtn, oauthBusy && styles.btnDisabled]}
                    onPress={() => void handleOAuthLogin('google')}
                    disabled={oauthBusy}
                  >
                    {oauthBusy ? (
                      <ActivityIndicator size="small" color="#0284c7" />
                    ) : (
                      <Text style={styles.googleBtnText}>
                        Google でログイン / 登録（記録を引き継ぐ）
                      </Text>
                    )}
                  </Pressable>
                )}

                {meta.oauthProviders.twitter && (
                  <Pressable
                    style={[styles.xBtn, oauthBusy && styles.btnDisabled]}
                    onPress={() => void handleOAuthLogin('twitter')}
                    disabled={oauthBusy}
                  >
                    <Text style={styles.xBtnText}>𝕏（Twitter）でログイン</Text>
                  </Pressable>
                )}

                {meta.oauthProviders.apple && (
                  <Pressable
                    style={[styles.appleBtn, oauthBusy && styles.btnDisabled]}
                    onPress={() => void handleOAuthLogin('apple')}
                    disabled={oauthBusy}
                  >
                    <Text style={styles.appleBtnText}>Apple でサインイン</Text>
                  </Pressable>
                )}
              </>
            ) : (
              <Text style={styles.oauthUnavailableText}>
                現在この環境では外部ログインが設定されていません（ゲストのまま探索できます）
              </Text>
            )}
          </View>
        )}

        {user && settings.publicProfileStats && (
          <Pressable
            onPress={() =>
              void Linking.openURL(
                `${webOrigin.replace(/\/$/, '')}/users/${encodeURIComponent(user.id)}`,
              )
            }
          >
            <Text style={styles.publicProfileLink}>
              🔗 公開用の巡礼実績ページを見る（写真やメモは含まれません）
            </Text>
          </Pressable>
        )}
      </View>

      {/* 巡礼実績スタッツ */}
      <View style={styles.statsGrid}>
        <View style={styles.statBox}>
          <Text style={styles.statNum}>{visitedCount}</Text>
          <Text style={styles.statLabel}>訪問達成</Text>
        </View>
        <View style={styles.statBox}>
          <Text style={[styles.statNum, { color: '#059669' }]}>
            {selfDiscoveredCount}
          </Text>
          <Text style={styles.statLabel}>自力発見✨</Text>
        </View>
        <View style={styles.statBox}>
          <Text style={[styles.statNum, { color: '#7c3aed' }]}>{prefCount}</Text>
          <Text style={styles.statLabel}>制覇都道府県</Text>
        </View>
      </View>

      {/* 設定画面への案内カード */}
      <Pressable
        style={styles.settingsNavCard}
        onPress={() => router.push('/settings')}
      >
        <View style={{ flex: 1 }}>
          <Text style={styles.settingsNavTitle}>
            ⚙️ 探索難易度・通知・プロフィール設定
          </Text>
          <Text style={styles.settingsNavSub}>
            伏せ字レベル・接近通知・ニックネームを変更できます
          </Text>
        </View>
        <Text style={styles.settingsNavArrow}>開く →</Text>
      </Pressable>

      {/* 巡礼アルバム（#4, #5, #11, #12） */}
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>
          📔 {ALBUM_COPY.title}（{visitEntries.length}件）
        </Text>
        <Text style={styles.albumNotice}>{ALBUM_COPY.notice}</Text>
        {visitEntries.length === 0 ? (
          <Text style={styles.emptyAlbum}>
            まだ解禁した聖地がありません。「探索」から聖地に近づいてみましょう！
          </Text>
        ) : (
          visitEntries.map((v) => {
            const badge = getVisitStatusBadge(v.status, v.selfDiscovered);
            return (
              <Pressable
                key={v.spotId}
                style={styles.albumItem}
                onPress={() =>
                  router.push(`/spot/${encodeURIComponent(v.spotId)}`)
                }
              >
                <PrivatePhotoThumb visit={v} />
                <View style={{ flex: 1 }}>
                  <View style={styles.albumBadgeRow}>
                    <View
                      style={[
                        styles.albumStatusPill,
                        { backgroundColor: badge.bg },
                      ]}
                    >
                      <Text
                        style={[styles.albumStatusText, { color: badge.fg }]}
                      >
                        {badge.text}
                      </Text>
                    </View>
                    <Text style={styles.albumMeta}>
                      {v.prefecture} ・{' '}
                      {new Date(v.visitedAt).toLocaleDateString('ja-JP')}
                    </Text>
                  </View>
                  <Text style={styles.albumSpotTitle}>{v.spotTitle}</Text>
                  {v.privateMemo ? (
                    <Text style={styles.albumMemo} numberOfLines={2}>
                      📝 {v.privateMemo}
                    </Text>
                  ) : null}
                </View>
              </Pressable>
            );
          })
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  content: { padding: 14, gap: 14, paddingBottom: 40 },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    gap: 10,
  },
  accountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  userName: { fontSize: 15, fontWeight: '800', color: '#0f172a' },
  userSub: { fontSize: 11, color: '#64748b', marginTop: 3 },
  oauthBtnStack: { gap: 8, marginTop: 4 },
  googleBtn: {
    backgroundColor: '#f0f9ff',
    borderWidth: 1,
    borderColor: '#7dd3fc',
    paddingVertical: 11,
    paddingHorizontal: 14,
    borderRadius: 10,
    alignItems: 'center',
  },
  googleBtnText: { color: '#0369a1', fontSize: 13, fontWeight: '800' },
  xBtn: {
    backgroundColor: '#0f172a',
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  xBtnText: { color: '#ffffff', fontSize: 12, fontWeight: '800' },
  appleBtn: {
    backgroundColor: '#000000',
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  appleBtnText: { color: '#ffffff', fontSize: 12, fontWeight: '800' },
  oauthUnavailableText: {
    fontSize: 11,
    color: '#64748b',
    backgroundColor: '#f8fafc',
    padding: 10,
    borderRadius: 8,
    textAlign: 'center',
  },
  publicProfileLink: {
    fontSize: 11,
    fontWeight: '700',
    color: '#0284c7',
    textDecorationLine: 'underline',
  },
  btnDisabled: { opacity: 0.6 },
  outlineBtn: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  outlineBtnText: { color: '#334155', fontSize: 12, fontWeight: '700' },
  statsGrid: { flexDirection: 'row', gap: 10 },
  statBox: {
    flex: 1,
    backgroundColor: '#ffffff',
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  statNum: { fontSize: 22, fontWeight: '900', color: '#0284c7' },
  statLabel: { fontSize: 11, color: '#64748b', fontWeight: '700', marginTop: 2 },
  settingsNavCard: {
    backgroundColor: '#ffffff',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#bae6fd',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  settingsNavTitle: { fontSize: 13, fontWeight: '800', color: '#0c4a6e' },
  settingsNavSub: { fontSize: 11, color: '#64748b', marginTop: 2 },
  settingsNavArrow: { fontSize: 12, fontWeight: '800', color: '#0284c7' },
  sectionTitle: { fontSize: 14, fontWeight: '800', color: '#0c4a6e' },
  albumNotice: { fontSize: 11, color: '#64748b', lineHeight: 16 },
  emptyAlbum: { fontSize: 12, color: '#64748b', paddingVertical: 12 },
  albumItem: {
    flexDirection: 'row',
    gap: 10,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
    alignItems: 'center',
  },
  albumThumb: {
    width: 60,
    height: 60,
    borderRadius: 10,
    backgroundColor: '#e2e8f0',
  },
  albumBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 2,
  },
  albumStatusPill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  albumStatusText: { fontSize: 10, fontWeight: '800' },
  albumSpotTitle: { fontSize: 14, fontWeight: '800', color: '#0f172a' },
  albumMeta: { fontSize: 11, color: '#64748b' },
  albumMemo: { fontSize: 12, color: '#334155', marginTop: 4 },
});
