import {
  getCompassProximityTier,
  MEDIA_CATEGORY_META,
  type MaskedSpotSummary,
} from '@seichi/shared';
import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Easing,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { mobileApi, primeUnlockedSpotDetail } from '@/api/client.ts';
import { useApp } from '@/context/AppContext.tsx';

// SeichiCompass-Android (CompassFragment.kt) の historySize = 10 移動平均フィルタを再現
const COMPASS_HISTORY_SIZE = 10;

function computeShortestAngleTarget(prevContinuous: number, nextDeg: number): number {
  const prevMod = ((prevContinuous % 360) + 360) % 360;
  let diff = nextDeg - prevMod;
  if (diff > 180) diff -= 360;
  if (diff < -180) diff += 360;
  return prevContinuous + diff;
}

export default function NativeCompassScreen() {
  const router = useRouter();
  const { id, forceCompass } = useLocalSearchParams<{
    id: string;
    forceCompass?: string;
  }>();
  const spotId = String(id ?? '');

  const {
    meta,
    spots,
    visits,
    coords,
    usingRealGps,
    settings,
    setSimulatedCoords,
    reloadSession,
    refreshSpots,
  } = useApp();

  const listSummary = spots.find((s) => s.id === spotId);
  const [fallbackSummary, setFallbackSummary] =
    useState<MaskedSpotSummary | null>(null);
  const summary =
    listSummary ??
    (fallbackSummary?.id === spotId ? fallbackSummary : undefined);
  const existingVisit = visits[spotId];

  const [deviceHeadingDeg, setDeviceHeadingDeg] = useState(0);
  const [livePos, setLivePos] = useState(coords);
  const [hasLiveFix, setHasLiveFix] = useState(usingRealGps);
  const [distanceMeters, setDistanceMeters] = useState(
    summary?.distanceMeters ?? 9999,
  );
  const [bearingDeg, setBearingDeg] = useState(summary?.bearingDeg ?? 0);
  const [arrivalRadiusMeters, setArrivalRadiusMeters] = useState(
    summary?.arrivalRadiusMeters ?? 40,
  );
  const [busy, setBusy] = useState(false);

  const hasLiveFixRef = useRef(usingRealGps);
  const hasWatchFixRef = useRef(false);
  const hapticArrivedRef = useRef(false);
  const hapticHotRef = useRef(false);
  const autoUnlockTriggeredRef = useRef(false);

  // 滑らかで最短経路回転する Animated.Value
  const needleContinuousRef = useRef(0);
  const dialContinuousRef = useRef(0);
  const needleAnim = useRef(new Animated.Value(0)).current;
  const dialAnim = useRef(new Animated.Value(0)).current;

  // レーダー波紋（ピコンピコン演出）2重アニメーション
  const pulse1 = useRef(new Animated.Value(0)).current;
  const pulse2 = useRef(new Animated.Value(0)).current;

  // SeichiCompass-Android (CompassFragment.kt) の anglesHistory (historySize = 10) リングバッファ
  const headingSinHistoryRef = useRef<number[]>(
    new Array(COMPASS_HISTORY_SIZE).fill(0),
  );
  const headingCosHistoryRef = useRef<number[]>(
    new Array(COMPASS_HISTORY_SIZE).fill(1),
  );
  const headingHistoryPosRef = useRef(0);
  const headingHistoryCountRef = useRef(0);

  useEffect(() => {
    if (usingRealGps && !hasWatchFixRef.current) {
      setLivePos({ lat: coords.lat, lng: coords.lng });
      hasLiveFixRef.current = true;
      setHasLiveFix(true);
    }
  }, [usingRealGps, coords.lat, coords.lng]);

  // 既に探索済み（訪問済またはギブアップ済）の場合、?forceCompass=1 でない限り詳細画面へ遷移（#5）
  useEffect(() => {
    if (
      existingVisit &&
      forceCompass !== '1' &&
      !autoUnlockTriggeredRef.current
    ) {
      router.replace(`/spot/${encodeURIComponent(spotId)}`);
    }
  }, [existingVisit, forceCompass, spotId, router]);

  // ディープリンクやプッシュ通知で最寄り250件外の聖地が開かれた場合も単体サマリを取得
  useEffect(() => {
    if (!spotId || listSummary) return;
    let cancelled = false;
    void mobileApi
      .fetchSpotSummary(spotId, {
        lat: coords.lat,
        lng: coords.lng,
        maskLevel: settings.maskLevel,
        tagVisibility: settings.tagVisibility,
        mapMode: settings.mapMode,
      })
      .then((res) => {
        if (!cancelled) {
          setFallbackSummary(res.spot);
          setDistanceMeters(res.spot.distanceMeters);
          setBearingDeg(res.spot.bearingDeg);
          setArrivalRadiusMeters(res.spot.arrivalRadiusMeters);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [
    spotId,
    listSummary,
    coords.lat,
    coords.lng,
    settings.maskLevel,
    settings.tagVisibility,
    settings.mapMode,
  ]);

  // 1. 電子磁気コンパス（10サンプル移動平均フィルタ） + 高精度GPS距離更新
  useEffect(() => {
    let cancelled = false;
    let headingSub: Location.LocationSubscription | null = null;
    let posSub: Location.LocationSubscription | null = null;

    headingHistoryPosRef.current = 0;
    headingHistoryCountRef.current = 0;
    headingSinHistoryRef.current.fill(0);
    headingCosHistoryRef.current.fill(1);

    void (async () => {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (cancelled || perm.status !== 'granted') return;

      const nextHeadingSub = await Location.watchHeadingAsync((heading) => {
        const rawDeg =
          heading.trueHeading >= 0 ? heading.trueHeading : heading.magHeading;
        const rad = (rawDeg * Math.PI) / 180;
        const pos = headingHistoryPosRef.current;
        headingSinHistoryRef.current[pos] = Math.sin(rad);
        headingCosHistoryRef.current[pos] = Math.cos(rad);
        headingHistoryPosRef.current = (pos + 1) % COMPASS_HISTORY_SIZE;
        headingHistoryCountRef.current = Math.min(
          COMPASS_HISTORY_SIZE,
          headingHistoryCountRef.current + 1,
        );

        const count = headingHistoryCountRef.current;
        let sumSin = 0;
        let sumCos = 0;
        for (let i = 0; i < count; i++) {
          sumSin += headingSinHistoryRef.current[i]!;
          sumCos += headingCosHistoryRef.current[i]!;
        }
        const avgDeg =
          ((Math.atan2(sumSin / count, sumCos / count) * 180) / Math.PI + 360) %
          360;
        setDeviceHeadingDeg(avgDeg);
      });
      if (cancelled) {
        nextHeadingSub.remove();
        return;
      }
      headingSub = nextHeadingSub;

      const nextPosSub = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.BestForNavigation,
          distanceInterval: 1,
          timeInterval: 1000,
        },
        (loc) => {
          hasWatchFixRef.current = true;
          hasLiveFixRef.current = true;
          setHasLiveFix(true);
          setLivePos({
            lat: loc.coords.latitude,
            lng: loc.coords.longitude,
          });
        },
      );
      if (cancelled) {
        nextPosSub.remove();
        return;
      }
      posSub = nextPosSub;
    })();

    return () => {
      cancelled = true;
      headingSub?.remove();
      posSub?.remove();
    };
  }, []);

  const handleUnlock = useCallback(
    async (
      mode: 'arrive' | 'give_up',
      overridePos?: { lat: number; lng: number },
    ) => {
      setBusy(true);
      try {
        const targetPos = overridePos ?? livePos;
        const res = await mobileApi.unlockSpot(spotId, {
          userLat: targetPos.lat,
          userLng: targetPos.lng,
          mode,
          mapMode: settings.mapMode,
        });
        primeUnlockedSpotDetail(spotId, res);
        if (mode !== 'arrive') {
          void Haptics.notificationAsync(
            Haptics.NotificationFeedbackType.Success,
          ).catch(() => {});
        }
        void reloadSession().catch(() => {});
        void refreshSpots().catch(() => {});
        router.replace(
          mode === 'arrive'
            ? `/spot/${encodeURIComponent(spotId)}?justArrived=1`
            : `/spot/${encodeURIComponent(spotId)}`,
        );
      } catch (err) {
        autoUnlockTriggeredRef.current = false;
        if (!overridePos) {
          Alert.alert(
            '解禁できませんでした',
            err instanceof Error ? err.message : 'もう少し聖地に近づいてください',
          );
        }
      } finally {
        setBusy(false);
      }
    },
    [spotId, livePos, settings.mapMode, reloadSession, refreshSpots, router],
  );

  // 2. サーバーから現在地との正確な距離・方位を取得（実GPSまたはデモワープ確定時のみ自動到着判定）
  const syncBearing = useCallback(
    async (lat: number, lng: number) => {
      if (!spotId) return;
      try {
        const res = await mobileApi.fetchBearing(spotId, lat, lng);
        setDistanceMeters(res.distanceMeters);
        setBearingDeg(res.bearingDeg);
        setArrivalRadiusMeters(res.arrivalRadiusMeters);

        if (!hasLiveFixRef.current) return;

        const tierInfo = getCompassProximityTier(
          res.distanceMeters,
          res.arrivalRadiusMeters,
        );
        if (tierInfo.tier === 'hot' && !hapticHotRef.current) {
          hapticHotRef.current = true;
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        }

        if (res.distanceMeters <= res.arrivalRadiusMeters) {
          // 未達成スポット（未訪問またはギブアップ閲覧）が到着圏内に入ったら自動で達成解禁して詳細へ遷移
          if (
            existingVisit?.status !== 'visited' &&
            !autoUnlockTriggeredRef.current
          ) {
            autoUnlockTriggeredRef.current = true;
            void handleUnlock('arrive', { lat, lng });
          } else if (!hapticArrivedRef.current) {
            hapticArrivedRef.current = true;
            void Haptics.notificationAsync(
              Haptics.NotificationFeedbackType.Success,
            );
          }
        }
      } catch {
        // Ignore transient network errors
      }
    },
    [spotId, existingVisit?.status, handleUnlock],
  );

  useEffect(() => {
    if (!hasLiveFix) return;
    void syncBearing(livePos.lat, livePos.lng);
  }, [hasLiveFix, livePos.lat, livePos.lng, syncBearing]);

  const proximity = hasLiveFix
    ? getCompassProximityTier(distanceMeters, arrivalRadiusMeters)
    : {
        tier: 'far' as const,
        accentColor: '#64748b',
        pulseIntervalMs: 2600,
        signalStrength: 0,
        message: '📡 現在地GPSを測定中...',
      };
  const withinArrivalZone = hasLiveFix && distanceMeters <= arrivalRadiusMeters;
  const relativeArrowAngle = (bearingDeg - deviceHeadingDeg + 360) % 360;

  // 最短経路角度アニメーション更新
  useEffect(() => {
    const nextNeedle = computeShortestAngleTarget(
      needleContinuousRef.current,
      relativeArrowAngle,
    );
    needleContinuousRef.current = nextNeedle;
    Animated.timing(needleAnim, {
      toValue: nextNeedle,
      duration: 160,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start();

    const nextDial = computeShortestAngleTarget(
      dialContinuousRef.current,
      (360 - deviceHeadingDeg) % 360,
    );
    dialContinuousRef.current = nextDial;
    Animated.timing(dialAnim, {
      toValue: nextDial,
      duration: 160,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start();
  }, [relativeArrowAngle, deviceHeadingDeg, needleAnim, dialAnim]);

  // 距離ティア連動レーダー波紋アニメーション
  useEffect(() => {
    pulse1.setValue(0);
    pulse2.setValue(0);
    if (!hasLiveFix) return;
    const dur = proximity.pulseIntervalMs;

    const anim1 = Animated.loop(
      Animated.timing(pulse1, {
        toValue: 1,
        duration: dur,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    );
    const anim2 = Animated.loop(
      Animated.timing(pulse2, {
        toValue: 1,
        duration: dur,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    );

    anim1.start();
    const timer = setTimeout(() => {
      anim2.start();
    }, Math.round(dur / 2));

    return () => {
      clearTimeout(timer);
      anim1.stop();
      anim2.stop();
    };
  }, [hasLiveFix, proximity.pulseIntervalMs, pulse1, pulse2]);

  const handleDemoApproach = async () => {
    try {
      const demo = await mobileApi.simulateDemoApproach(spotId);
      hasWatchFixRef.current = true;
      hasLiveFixRef.current = true;
      setHasLiveFix(true);
      setLivePos(demo);
      setSimulatedCoords(demo.lat, demo.lng);
      await syncBearing(demo.lat, demo.lng);
    } catch (err) {
      Alert.alert(
        'デモ移動エラー',
        err instanceof Error ? err.message : '移動できませんでした',
      );
    }
  };

  const needleRotateStr = needleAnim.interpolate({
    inputRange: [-360000, 360000],
    outputRange: ['-360000deg', '360000deg'],
  });
  const dialRotateStr = dialAnim.interpolate({
    inputRange: [-360000, 360000],
    outputRange: ['-360000deg', '360000deg'],
  });

  const pulse1Scale = pulse1.interpolate({
    inputRange: [0, 1],
    outputRange: [0.88, 1.38],
  });
  const pulse1Opacity = pulse1.interpolate({
    inputRange: [0, 0.25, 1],
    outputRange: [0.65, 0.45, 0],
  });
  const pulse2Scale = pulse2.interpolate({
    inputRange: [0, 1],
    outputRange: [0.88, 1.38],
  });
  // 初期値 0 の待機中は透明(0)にして静止リングが見えないようにする
  const pulse2Opacity = pulse2.interpolate({
    inputRange: [0, 0.001, 0.25, 1],
    outputRange: [0, 0.65, 0.45, 0],
  });

  const isAlreadyVisited = existingVisit?.status === 'visited';
  const arriveDisabled = busy || (!isAlreadyVisited && !withinArrivalZone);

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.compassCard}>
        <Text style={styles.prefPill}>
          {summary?.prefecture ?? '聖地探索'}・到着判定 {arrivalRadiusMeters}m圏内
        </Text>
        <Text style={styles.spotHeading}>{summary?.displayTitle ?? '？？？'}</Text>

        {/* レーダー信号インジケーター */}
        <View style={styles.signalPill}>
          <View style={styles.signalBars}>
            {[1, 2, 3, 4].map((bar) => (
              <View
                key={bar}
                style={[
                  styles.signalBar,
                  {
                    height: bar * 3 + 4,
                    backgroundColor:
                      bar <= proximity.signalStrength
                        ? proximity.accentColor
                        : '#cbd5e1',
                  },
                ]}
              />
            ))}
          </View>
          <Text style={[styles.signalText, { color: proximity.accentColor }]}>
            {proximity.message}
          </Text>
        </View>

        {/* ヒントタグ */}
        {summary && (
          <View style={styles.hintTags}>
            {summary.visibleMediaCategories.map((cat) => (
              <View
                key={cat}
                style={[
                  styles.hintMediaTag,
                  { backgroundColor: MEDIA_CATEGORY_META[cat].color },
                ]}
              >
                <Text style={styles.hintMediaTagText}>
                  #{MEDIA_CATEGORY_META[cat].shortLabel}
                </Text>
              </View>
            ))}
            {summary.visibleMembers.slice(0, 4).map((m) => (
              <View key={m} style={styles.hintMemberTag}>
                <Text style={styles.hintMemberTagText}>#{m}</Text>
              </View>
            ))}
          </View>
        )}

        {/* レーダー波紋 ＋ スタイリッシュコンパスダイヤル */}
        <View style={styles.dialStage}>
          {hasLiveFix && (
            <>
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.radarPulseRing,
                  {
                    borderColor: proximity.accentColor,
                    opacity: pulse1Opacity,
                    transform: [{ scale: pulse1Scale }],
                  },
                ]}
              />
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.radarPulseRing,
                  {
                    borderColor: proximity.accentColor,
                    opacity: pulse2Opacity,
                    transform: [{ scale: pulse2Scale }],
                  },
                ]}
              />
            </>
          )}

          <View
            style={[
              styles.compassDial,
              { borderColor: proximity.accentColor },
              withinArrivalZone && styles.compassDialArrived,
            ]}
          >
            {/* 回転する方位目盛り */}
            <Animated.View
              style={[
                styles.dialRing,
                { transform: [{ rotate: dialRotateStr }] },
              ]}
            >
              <Text style={[styles.cardinalText, styles.cardinalN]}>N</Text>
              <Text style={[styles.cardinalText, styles.cardinalE]}>E</Text>
              <Text style={[styles.cardinalText, styles.cardinalS]}>S</Text>
              <Text style={[styles.cardinalText, styles.cardinalW]}>W</Text>
            </Animated.View>

            {/* 多層立体コンパス針 */}
            <Animated.View
              style={[
                styles.compassNeedleWrap,
                { transform: [{ rotate: needleRotateStr }] },
              ]}
            >
              <View style={styles.needleNorthShadow} />
              <View style={styles.needleNorth} />
              <View style={styles.needleNorthHighlight} />
              <View style={styles.needleSouth} />
              <View style={styles.needlePivotOuter}>
                <View style={styles.needlePivotInner} />
              </View>
            </Animated.View>
          </View>
        </View>

        <View style={styles.toSeichiBlock}>
          <Text style={styles.toSeichiLabel}>聖地まで</Text>
          <Text
            style={[
              styles.seichiDistanceText,
              { color: proximity.accentColor },
            ]}
          >
            {hasLiveFix
              ? `${Math.round(distanceMeters).toLocaleString()} m`
              : '--- m'}
          </Text>
          <Text style={styles.arrivalHint}>
            {!hasLiveFix
              ? '📡 現在地GPSを取得中です（位置情報へのアクセスを許可してください）'
              : withinArrivalZone
                ? '🎉 到着判定圏内に入りました！'
                : `到着解禁まで半径 ${arrivalRadiusMeters}m 以内へ接近`}
          </Text>
        </View>

        {/* アクションボタン群 */}
        <View style={styles.actionGroup}>
          <Pressable
            style={[
              styles.arriveBtn,
              arriveDisabled && styles.arriveBtnDisabled,
            ]}
            onPress={() => {
              if (isAlreadyVisited) {
                router.replace(`/spot/${encodeURIComponent(spotId)}`);
              } else {
                void handleUnlock('arrive');
              }
            }}
            disabled={arriveDisabled}
          >
            {busy ? (
              <ActivityIndicator size="small" color="#ffffff" />
            ) : (
              <Text style={styles.arriveBtnText}>
                {!hasLiveFix && !isAlreadyVisited
                  ? '📡 現在地GPSを取得中...'
                  : isAlreadyVisited
                    ? '聖地の詳細を見る'
                    : existingVisit?.status === 'give_up'
                      ? '🎉 聖地を発見！（訪問達成へ昇格）'
                      : '🎉 聖地を発見！'}
              </Text>
            )}
          </Pressable>

          {!existingVisit && (
            <Pressable
              style={styles.giveUpBtn}
              onPress={() =>
                Alert.alert(
                  'ギブアップ救済確認',
                  '現在地から離れていても正解・元ネタ詳細を閲覧できます（訪問実績バッジは付与されませんが、後日現地へ行けば訪問達成に昇格できます）。開きますか？',
                  [
                    { text: 'まだ自力で探す', style: 'cancel' },
                    {
                      text: '正解を見る',
                      onPress: () => void handleUnlock('give_up'),
                    },
                  ],
                )
              }
              disabled={busy}
            >
              <Text style={styles.giveUpBtnText}>
                🏳️ どうしても近づけないので正解を見る（救済）
              </Text>
            </Pressable>
          )}

          {meta?.enableDemoSimulator === true && (
            <Pressable
              style={styles.demoBtn}
              onPress={() => void handleDemoApproach()}
            >
              <Text style={styles.demoBtnText}>
                🧪 室内テスト用: 聖地の近く（到着圏内）へ仮想ワープ
              </Text>
            </Pressable>
          )}
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  content: { padding: 14, gap: 14, paddingBottom: 44 },
  compassCard: {
    backgroundColor: '#ffffff',
    borderRadius: 20,
    padding: 18,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#bae6fd',
  },
  prefPill: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0369a1',
    backgroundColor: '#e0f2fe',
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
  },
  spotHeading: {
    fontSize: 21,
    fontWeight: '900',
    color: '#0f172a',
    marginTop: 8,
    textAlign: 'center',
  },
  signalPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 5,
    marginTop: 10,
  },
  signalBars: { flexDirection: 'row', alignItems: 'flex-end', gap: 2 },
  signalBar: { width: 4, borderRadius: 2 },
  signalText: { fontSize: 11, fontWeight: '800' },
  hintTags: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 5,
    marginTop: 10,
  },
  hintMediaTag: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
  hintMediaTagText: { color: '#ffffff', fontSize: 10, fontWeight: '800' },
  hintMemberTag: {
    backgroundColor: '#f0f9ff',
    borderWidth: 1,
    borderColor: '#bae6fd',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  hintMemberTagText: { color: '#0369a1', fontSize: 10, fontWeight: '700' },
  dialStage: {
    width: 260,
    height: 260,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 14,
    marginBottom: 8,
  },
  radarPulseRing: {
    position: 'absolute',
    width: 224,
    height: 224,
    borderRadius: 112,
    borderWidth: 2.5,
  },
  compassDial: {
    width: 224,
    height: 224,
    borderRadius: 112,
    backgroundColor: '#ffffff',
    borderWidth: 4,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#0284c7',
    shadowOpacity: 0.14,
    shadowRadius: 14,
    elevation: 4,
  },
  compassDialArrived: {
    backgroundColor: '#ecfdf5',
  },
  dialRing: {
    position: 'absolute',
    inset: 8,
    borderRadius: 104,
    borderWidth: 1,
    borderColor: '#bae6fd',
    borderStyle: 'dashed',
  },
  cardinalText: {
    position: 'absolute',
    fontSize: 12,
    fontWeight: '900',
    color: '#64748b',
  },
  cardinalN: { top: 4, alignSelf: 'center', color: '#ef4444' },
  cardinalE: { right: 6, top: '46%' },
  cardinalS: { bottom: 4, alignSelf: 'center' },
  cardinalW: { left: 6, top: '46%' },
  compassNeedleWrap: {
    width: 170,
    height: 170,
    justifyContent: 'center',
    alignItems: 'center',
  },
  needleNorthShadow: {
    position: 'absolute',
    top: 16,
    width: 0,
    height: 0,
    borderLeftWidth: 18,
    borderRightWidth: 18,
    borderBottomWidth: 71,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderBottomColor: 'rgba(15, 23, 42, 0.12)',
    transform: [{ translateY: 2 }],
  },
  needleNorth: {
    position: 'absolute',
    top: 14,
    width: 0,
    height: 0,
    borderLeftWidth: 16,
    borderRightWidth: 16,
    borderBottomWidth: 71,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderBottomColor: '#dc2626',
  },
  needleNorthHighlight: {
    position: 'absolute',
    top: 16,
    width: 0,
    height: 0,
    borderLeftWidth: 7,
    borderRightWidth: 0,
    borderBottomWidth: 68,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderBottomColor: '#f87171',
    transform: [{ translateX: -3.5 }],
  },
  needleSouth: {
    position: 'absolute',
    bottom: 14,
    width: 0,
    height: 0,
    borderLeftWidth: 16,
    borderRightWidth: 16,
    borderTopWidth: 71,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderTopColor: '#cbd5e1',
  },
  needlePivotOuter: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#fbbf24',
    borderWidth: 2.5,
    borderColor: '#ffffff',
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#0f172a',
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 3,
  },
  needlePivotInner: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: '#0f172a',
  },
  toSeichiBlock: {
    alignItems: 'center',
    marginBottom: 16,
  },
  toSeichiLabel: {
    fontSize: 22,
    fontWeight: '800',
    color: '#0f172a',
    textAlign: 'center',
  },
  seichiDistanceText: {
    fontSize: 34,
    fontWeight: '900',
    textAlign: 'center',
    marginTop: 2,
  },
  arrivalHint: {
    fontSize: 11,
    color: '#475569',
    textAlign: 'center',
    marginTop: 6,
    fontWeight: '600',
  },
  actionGroup: { width: '100%', gap: 8 },
  arriveBtn: {
    backgroundColor: '#059669',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
  },
  arriveBtnDisabled: { backgroundColor: '#94a3b8' },
  arriveBtnText: { color: '#ffffff', fontSize: 14, fontWeight: '800' },
  giveUpBtn: {
    backgroundColor: '#fffbeb',
    borderWidth: 1,
    borderColor: '#fcd34d',
    paddingVertical: 11,
    borderRadius: 12,
    alignItems: 'center',
  },
  giveUpBtnText: { color: '#92400e', fontSize: 12, fontWeight: '700' },
  demoBtn: {
    backgroundColor: '#f1f5f9',
    paddingVertical: 9,
    borderRadius: 10,
    alignItems: 'center',
  },
  demoBtnText: { color: '#475569', fontSize: 11, fontWeight: '600' },
});
