import {
  getVisitStatusBadge,
  type MaskedSpotSummary,
  type Spot,
  type SpotComment,
  type VisitRecord,
} from '@seichi/shared';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { consumeUnlockedSpotDetail, mobileApi } from '@/api/client.ts';
import { ArrivalCelebration } from '@/components/ArrivalCelebration.tsx';
import { SpotDetailContent } from '@/components/SpotDetailContent.tsx';
import { useApp } from '@/context/AppContext.tsx';

export default function UnlockedSpotDetailScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { id, justArrived } = useLocalSearchParams<{
    id: string;
    justArrived?: string;
  }>();
  const spotId = String(id ?? '');

  const { coords, settings, visits } = useApp();
  const [spot, setSpot] = useState<Spot | null>(null);
  const [visitRecord, setVisitRecord] = useState<VisitRecord | undefined>(
    visits[spotId],
  );
  const [comments, setComments] = useState<SpotComment[]>([]);
  const [nearbyUnvisitedSpots, setNearbyUnvisitedSpots] = useState<
    MaskedSpotSummary[]
  >([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showCelebration, setShowCelebration] = useState(false);
  const celebrationShownSpotIdRef = useRef<string | null>(null);

  const coordsRef = useRef(coords);
  coordsRef.current = coords;
  const mapModeRef = useRef(settings.mapMode);
  mapModeRef.current = settings.mapMode;
  const visitsRef = useRef(visits);
  visitsRef.current = visits;
  const loadedSpotIdRef = useRef<string | null>(null);

  // GPS座標の変化で再ロード・アンマウントして入力中のメモ/コメントを消さないよう spotId のみに依存させる
  useEffect(() => {
    if (!spotId || loadedSpotIdRef.current === spotId) return;
    loadedSpotIdRef.current = spotId;

    const primed = consumeUnlockedSpotDetail(spotId);
    if (primed) {
      setSpot(primed.spot);
      setVisitRecord(primed.visit ?? visitsRef.current[spotId]);
      setComments(primed.comments);
      setNearbyUnvisitedSpots(primed.nearbyUnvisitedSpots ?? []);
      setErrorMsg(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);
    void mobileApi
      .unlockSpot(spotId, {
        userLat: coordsRef.current.lat,
        userLng: coordsRef.current.lng,
        mode: 'view_unlocked',
        mapMode: mapModeRef.current,
      })
      .then((res) => {
        if (cancelled) return;
        setSpot(res.spot);
        setVisitRecord(res.visit ?? visitsRef.current[spotId]);
        setComments(res.comments);
        setNearbyUnvisitedSpots(res.nearbyUnvisitedSpots ?? []);
      })
      .catch((err) => {
        if (!cancelled) {
          loadedSpotIdRef.current = null;
          setErrorMsg(
            err instanceof Error
              ? err.message
              : '聖地データの取得に失敗しました',
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [spotId]);

  useEffect(() => {
    if (
      justArrived === '1' &&
      spot &&
      spot.id === spotId &&
      !loading &&
      celebrationShownSpotIdRef.current !== spotId
    ) {
      celebrationShownSpotIdRef.current = spotId;
      setShowCelebration(true);
    }
  }, [justArrived, spot, spotId, loading]);

  const handleCelebrationFinish = useCallback(() => {
    setShowCelebration(false);
  }, []);

  if (loading) {
    return (
      <View style={styles.centerBox}>
        <ActivityIndicator size="large" color="#0284c7" />
        <Text style={styles.loadingText}>聖地詳細を読み込み中...</Text>
      </View>
    );
  }

  if (errorMsg || !spot) {
    return (
      <View style={styles.centerBox}>
        <Text style={styles.errorText}>
          {errorMsg ?? 'この聖地はまだ解禁されていません'}
        </Text>
        <Pressable
          style={styles.compassLinkBtn}
          onPress={() =>
            router.replace(`/compass/${encodeURIComponent(spotId)}`)
          }
        >
          <Text style={styles.compassLinkText}>🧭 コンパスで探す</Text>
        </Pressable>
      </View>
    );
  }

  const badge = getVisitStatusBadge(
    visitRecord?.status ?? 'visited',
    visitRecord?.selfDiscovered ?? false,
  );

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      enabled={Platform.OS === 'android'}
      behavior="height"
      keyboardVerticalOffset={insets.top + 56}
    >
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
      >
        {justArrived === '1' && (
          <View style={styles.arrivedBanner}>
            <Text style={styles.arrivedBannerText}>
              🎉 聖地を解禁しました！巡礼アルバムに写真やメモを残せます。
            </Text>
          </View>
        )}

        {/* スポットヘッダーカード */}
        <View style={styles.headerCard}>
          <View style={styles.badgeRow}>
            <Text style={styles.prefBadge}>{spot.prefecture}</Text>
            <View style={[styles.statusBadge, { backgroundColor: badge.bg }]}>
              <Text style={[styles.statusText, { color: badge.fg }]}>
                {badge.text}
              </Text>
            </View>
          </View>
          <Text style={styles.title}>{spot.title}</Text>

          {visitRecord?.status === 'give_up' ? (
            <Pressable
              style={styles.upgradeBtn}
              onPress={() =>
                router.push(
                  `/compass/${encodeURIComponent(spot.id)}?forceCompass=1`,
                )
              }
            >
              <Text style={styles.upgradeBtnText}>
                🧭 現地に行って訪問達成にする（コンパスを開く）
              </Text>
            </Pressable>
          ) : (
            <Pressable
              style={styles.subtleCompassLink}
              onPress={() =>
                router.push(
                  `/compass/${encodeURIComponent(spot.id)}?forceCompass=1`,
                )
              }
            >
              <Text style={styles.subtleCompassLinkText}>
                🧭 コンパスで位置を確認する
              </Text>
            </Pressable>
          )}
        </View>

        <SpotDetailContent
          spot={spot}
          visitRecord={visitRecord}
          initialComments={comments}
          nearbyUnvisitedSpots={nearbyUnvisitedSpots}
          onVisitUpdated={setVisitRecord}
        />
      </ScrollView>
      <ArrivalCelebration
        visible={showCelebration}
        spotTitle={spot.title}
        prefecture={spot.prefecture}
        selfDiscovered={Boolean(visitRecord?.selfDiscovered)}
        onFinish={handleCelebrationFinish}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  container: { flex: 1, backgroundColor: '#f8fafc' },
  content: { padding: 14, gap: 14, paddingBottom: 100 },
  centerBox: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
    backgroundColor: '#f8fafc',
    gap: 12,
  },
  loadingText: { fontSize: 13, color: '#64748b' },
  errorText: { fontSize: 14, color: '#334155', textAlign: 'center' },
  compassLinkBtn: {
    backgroundColor: '#0284c7',
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 12,
  },
  compassLinkText: { color: '#ffffff', fontSize: 13, fontWeight: '800' },
  arrivedBanner: {
    backgroundColor: '#dcfce7',
    borderColor: '#86efac',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  arrivedBannerText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#166534',
    textAlign: 'center',
  },
  headerCard: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#bae6fd',
    gap: 8,
  },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  prefBadge: {
    fontSize: 11,
    fontWeight: '700',
    color: '#0369a1',
    backgroundColor: '#e0f2fe',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  statusText: { fontSize: 11, fontWeight: '800' },
  title: { fontSize: 20, fontWeight: '900', color: '#0f172a' },
  upgradeBtn: {
    marginTop: 4,
    backgroundColor: '#059669',
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  upgradeBtnText: { color: '#ffffff', fontSize: 12, fontWeight: '800' },
  subtleCompassLink: {
    marginTop: 2,
    alignSelf: 'flex-start',
  },
  subtleCompassLinkText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0284c7',
  },
});
