import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';

interface ArrivalCelebrationProps {
  visible: boolean;
  spotTitle: string;
  prefecture: string;
  selfDiscovered: boolean;
  onFinish: () => void;
}

const CONFETTI_COLORS = [
  '#5bbee4',
  '#38bdf8',
  '#facc15',
  '#f59e0b',
  '#10b981',
  '#fb7185',
  '#a78bfa',
  '#ffffff',
] as const;

const TOTAL_PARTICLES = 54;

interface ParticleSpec {
  id: number;
  wave: 1 | 2;
  startX: number;
  startY: number;
  endX: number;
  peakY: number;
  endY: number;
  upDuration: number;
  fallDuration: number;
  delay: number;
  spinDeg: number;
  color: string;
  kind: 'ribbon' | 'square' | 'circle' | 'star';
  size: number;
}

function seededRand(seed: number): number {
  const x = Math.sin(seed * 9301 + 49297) * 233280;
  return x - Math.floor(x);
}

function buildParticleSpecs(width: number, height: number): ParticleSpec[] {
  const specs: ParticleSpec[] = [];

  // 第1波: 左下・右下のクラッカー2門から扇状に発射（34枚）
  for (let i = 0; i < 34; i++) {
    const fromLeft = i % 2 === 0;
    const r1 = seededRand(i * 3 + 1);
    const r2 = seededRand(i * 3 + 2);
    const r3 = seededRand(i * 3 + 3);
    const startX = fromLeft ? width * (0.08 + r1 * 0.14) : width * (0.78 + r1 * 0.14);
    const startY = height * 0.84;
    const spreadX = fromLeft
      ? width * (0.25 + r2 * 0.65)
      : width * (0.1 + r2 * 0.65);
    const peakY = height * (0.08 + r3 * 0.34);
    const endY = height * (0.78 + r1 * 0.25);

    const kinds: ParticleSpec['kind'][] = ['ribbon', 'square', 'circle', 'star'];
    specs.push({
      id: i,
      wave: 1,
      startX,
      startY,
      endX: spreadX,
      peakY,
      endY,
      upDuration: Math.round(380 + r2 * 180),
      fallDuration: Math.round(1650 + r3 * 650),
      delay: Math.round(r1 * 90),
      spinDeg: (fromLeft ? 1 : -1) * Math.round(540 + r2 * 540),
      color: CONFETTI_COLORS[i % CONFETTI_COLORS.length]!,
      kind: kinds[i % kinds.length]!,
      size: Math.round(9 + r3 * 7),
    });
  }

  // 第2波: 中央付近からの追いバースト（20枚）
  for (let j = 0; j < 20; j++) {
    const idx = 100 + j;
    const r1 = seededRand(idx * 5 + 1);
    const r2 = seededRand(idx * 5 + 2);
    const r3 = seededRand(idx * 5 + 3);
    const startX = width * (0.35 + r1 * 0.3);
    const startY = height * 0.45;
    const endX = width * (0.05 + r2 * 0.9);
    const peakY = height * (0.06 + r3 * 0.28);
    const endY = height * (0.8 + r1 * 0.22);

    const kinds: ParticleSpec['kind'][] = ['ribbon', 'star', 'square', 'circle'];
    specs.push({
      id: idx,
      wave: 2,
      startX,
      startY,
      endX,
      peakY,
      endY,
      upDuration: Math.round(320 + r2 * 160),
      fallDuration: Math.round(1500 + r3 * 600),
      delay: 320 + Math.round(r1 * 120),
      spinDeg: (j % 2 === 0 ? 1 : -1) * Math.round(480 + r3 * 480),
      color: CONFETTI_COLORS[(j + 2) % CONFETTI_COLORS.length]!,
      kind: kinds[j % kinds.length]!,
      size: Math.round(9 + r2 * 7),
    });
  }

  return specs;
}

export function ArrivalCelebration({
  visible,
  spotTitle,
  prefecture,
  selfDiscovered,
  onFinish,
}: ArrivalCelebrationProps) {
  const { width, height } = useWindowDimensions();
  const dimensionsRef = useRef({ width, height });
  dimensionsRef.current = { width, height };

  const [specs, setSpecs] = useState<ParticleSpec[]>(() =>
    buildParticleSpecs(width, height),
  );
  const [reduceMotion, setReduceMotion] = useState(false);

  const overlayOpacity = useRef(new Animated.Value(0)).current;
  const flashOpacity = useRef(new Animated.Value(0)).current;
  const ring1Scale = useRef(new Animated.Value(0.3)).current;
  const ring1Opacity = useRef(new Animated.Value(0)).current;
  const ring2Scale = useRef(new Animated.Value(0.3)).current;
  const ring2Opacity = useRef(new Animated.Value(0)).current;
  const cardScale = useRef(new Animated.Value(0.6)).current;
  const cardOpacity = useRef(new Animated.Value(0)).current;

  const particleAnims = useMemo(
    () =>
      Array.from({ length: TOTAL_PARTICLES }, () => ({
        x: new Animated.Value(0),
        y: new Animated.Value(0),
        rot: new Animated.Value(0),
        opacity: new Animated.Value(0),
      })),
    [],
  );

  const onFinishRef = useRef(onFinish);
  onFinishRef.current = onFinish;
  const dismissedRef = useRef(false);
  const hasStartedRef = useRef(false);
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  const clearTimers = useCallback(() => {
    for (const t of timersRef.current) {
      clearTimeout(t);
    }
    timersRef.current = [];
  }, []);

  const handleDismiss = useCallback(() => {
    if (dismissedRef.current) return;
    dismissedRef.current = true;
    clearTimers();
    Animated.timing(overlayOpacity, {
      toValue: 0,
      duration: 240,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start(() => {
      onFinishRef.current();
    });
  }, [clearTimers, overlayOpacity]);

  useEffect(() => {
    if (!visible) {
      hasStartedRef.current = false;
      return;
    }
    if (hasStartedRef.current) return;
    hasStartedRef.current = true;
    dismissedRef.current = false;
    clearTimers();

    let cancelled = false;
    let masterAnim: Animated.CompositeAnimation | null = null;

    const currentDims = dimensionsRef.current;
    const currentSpecs = buildParticleSpecs(currentDims.width, currentDims.height);
    setSpecs(currentSpecs);

    void AccessibilityInfo.isReduceMotionEnabled()
      .catch(() => false)
      .then((isReduced) => {
        if (cancelled || dismissedRef.current) return;
        setReduceMotion(Boolean(isReduced));

        overlayOpacity.setValue(0);
        cardScale.setValue(isReduced ? 1 : 0.55);
        cardOpacity.setValue(0);

        if (isReduced) {
          flashOpacity.setValue(0);
          ring1Opacity.setValue(0);
          ring2Opacity.setValue(0);
          for (const p of particleAnims) {
            p.opacity.setValue(0);
          }
          void Haptics.notificationAsync(
            Haptics.NotificationFeedbackType.Success,
          ).catch(() => {});

          masterAnim = Animated.parallel([
            Animated.timing(overlayOpacity, {
              toValue: 1,
              duration: 180,
              useNativeDriver: true,
            }),
            Animated.timing(cardOpacity, {
              toValue: 1,
              duration: 200,
              useNativeDriver: true,
            }),
          ]);
          masterAnim.start();
          timersRef.current.push(setTimeout(handleDismiss, 3600));
          return;
        }

        flashOpacity.setValue(0.45);
        ring1Scale.setValue(0.25);
        ring1Opacity.setValue(0.9);
        ring2Scale.setValue(0.25);
        ring2Opacity.setValue(0);

        // 連続ハプティクスカスケード（クラッカー発射の衝撃感を再現）
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(
          () => {},
        );
        timersRef.current.push(
          setTimeout(() => {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(
              () => {},
            );
          }, 110),
          setTimeout(() => {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
              () => {},
            );
          }, 230),
          setTimeout(() => {
            void Haptics.notificationAsync(
              Haptics.NotificationFeedbackType.Success,
            ).catch(() => {});
          }, 360),
        );

        const anims: Animated.CompositeAnimation[] = [
          Animated.timing(overlayOpacity, {
            toValue: 1,
            duration: 180,
            useNativeDriver: true,
          }),
          Animated.timing(flashOpacity, {
            toValue: 0,
            duration: 420,
            easing: Easing.out(Easing.quad),
            useNativeDriver: true,
          }),
          Animated.parallel([
            Animated.timing(ring1Scale, {
              toValue: 2.6,
              duration: 850,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: true,
            }),
            Animated.timing(ring1Opacity, {
              toValue: 0,
              duration: 850,
              easing: Easing.out(Easing.quad),
              useNativeDriver: true,
            }),
          ]),
          Animated.sequence([
            Animated.delay(180),
            Animated.parallel([
              Animated.timing(ring2Opacity, {
                toValue: 0.75,
                duration: 80,
                useNativeDriver: true,
              }),
              Animated.timing(ring2Scale, {
                toValue: 2.9,
                duration: 900,
                easing: Easing.out(Easing.cubic),
                useNativeDriver: true,
              }),
              Animated.sequence([
                Animated.delay(120),
                Animated.timing(ring2Opacity, {
                  toValue: 0,
                  duration: 780,
                  useNativeDriver: true,
                }),
              ]),
            ]),
          ]),
          Animated.parallel([
            Animated.spring(cardScale, {
              toValue: 1,
              friction: 5,
              tension: 88,
              useNativeDriver: true,
            }),
            Animated.timing(cardOpacity, {
              toValue: 1,
              duration: 240,
              useNativeDriver: true,
            }),
          ]),
        ];

        for (let i = 0; i < currentSpecs.length; i++) {
          const spec = currentSpecs[i]!;
          const p = particleAnims[i]!;
          p.x.setValue(spec.startX);
          p.y.setValue(spec.startY);
          p.rot.setValue(0);
          p.opacity.setValue(0);

          const total = spec.upDuration + spec.fallDuration;
          anims.push(
            Animated.sequence([
              Animated.delay(spec.delay),
              Animated.parallel([
                Animated.timing(p.x, {
                  toValue: spec.endX,
                  duration: total,
                  easing: Easing.out(Easing.quad),
                  useNativeDriver: true,
                }),
                Animated.sequence([
                  Animated.timing(p.y, {
                    toValue: spec.peakY,
                    duration: spec.upDuration,
                    easing: Easing.out(Easing.cubic),
                    useNativeDriver: true,
                  }),
                  Animated.timing(p.y, {
                    toValue: spec.endY,
                    duration: spec.fallDuration,
                    easing: Easing.in(Easing.quad),
                    useNativeDriver: true,
                  }),
                ]),
                Animated.timing(p.rot, {
                  toValue: spec.spinDeg,
                  duration: total,
                  easing: Easing.linear,
                  useNativeDriver: true,
                }),
                Animated.sequence([
                  Animated.timing(p.opacity, {
                    toValue: 1,
                    duration: 60,
                    useNativeDriver: true,
                  }),
                  Animated.delay(Math.max(200, total - 520)),
                  Animated.timing(p.opacity, {
                    toValue: 0,
                    duration: 460,
                    useNativeDriver: true,
                  }),
                ]),
              ]),
            ]),
          );
        }

        masterAnim = Animated.parallel(anims);
        masterAnim.start();
        timersRef.current.push(setTimeout(handleDismiss, 3900));
      });

    return () => {
      cancelled = true;
      clearTimers();
      masterAnim?.stop();
    };
  }, [
    visible,
    particleAnims,
    overlayOpacity,
    flashOpacity,
    ring1Scale,
    ring1Opacity,
    ring2Scale,
    ring2Opacity,
    cardScale,
    cardOpacity,
    clearTimers,
    handleDismiss,
  ]);

  if (!visible) return null;

  return (
    <Modal
      transparent
      animationType="none"
      visible={visible}
      statusBarTranslucent
      onRequestClose={handleDismiss}
    >
      <Animated.View style={[styles.backdrop, { opacity: overlayOpacity }]}>
        {!reduceMotion && (
          <>
            {/* 一瞬のフラッシュ演出 */}
            <Animated.View
              pointerEvents="none"
              style={[styles.flashLayer, { opacity: flashOpacity }]}
            />

            {/* 2重光輪パルス */}
            <Animated.View
              pointerEvents="none"
              style={[
                styles.haloRing,
                styles.haloSky,
                {
                  opacity: ring1Opacity,
                  transform: [{ scale: ring1Scale }],
                },
              ]}
            />
            <Animated.View
              pointerEvents="none"
              style={[
                styles.haloRing,
                styles.haloGold,
                {
                  opacity: ring2Opacity,
                  transform: [{ scale: ring2Scale }],
                },
              ]}
            />

            {/* クラッカー紙吹雪パーティクル */}
            <View pointerEvents="none" style={StyleSheet.absoluteFill}>
              {specs.map((spec, idx) => {
                const p = particleAnims[idx]!;
                const rotStr = p.rot.interpolate({
                  inputRange: [-3600, 3600],
                  outputRange: ['-3600deg', '3600deg'],
                });
                return (
                  <Animated.View
                    key={spec.id}
                    style={[
                      styles.particleBase,
                      {
                        opacity: p.opacity,
                        transform: [
                          { translateX: p.x },
                          { translateY: p.y },
                          { rotate: rotStr },
                        ],
                      },
                    ]}
                  >
                    {spec.kind === 'star' ? (
                      <Text
                        style={{
                          color: spec.color,
                          fontSize: spec.size + 4,
                          fontWeight: '900',
                        }}
                      >
                        ★
                      </Text>
                    ) : (
                      <View
                        style={{
                          width: spec.size,
                          height:
                            spec.kind === 'ribbon'
                              ? Math.round(spec.size * 1.8)
                              : spec.size,
                          borderRadius:
                            spec.kind === 'circle' ? spec.size / 2 : 3,
                          backgroundColor: spec.color,
                        }}
                      />
                    )}
                  </Animated.View>
                );
              })}
            </View>
          </>
        )}

        <Pressable style={styles.touchCatcher} onPress={handleDismiss}>
          <Animated.View
            style={[
              styles.card,
              {
                opacity: cardOpacity,
                transform: [{ scale: cardScale }],
              },
            ]}
          >
            <Text style={styles.crackerEmoji}>🎉</Text>
            <View
              style={[
                styles.badge,
                selfDiscovered ? styles.badgeSelf : styles.badgeArrived,
              ]}
            >
              <Text
                style={[
                  styles.badgeText,
                  selfDiscovered
                    ? styles.badgeSelfText
                    : styles.badgeArrivedText,
                ]}
              >
                {selfDiscovered
                  ? '✨ コンパス自力発見達成！'
                  : '🎊 聖地到着達成！'}
              </Text>
            </View>

            <Text style={styles.prefText}>{prefecture}</Text>
            <Text style={styles.spotTitle} numberOfLines={3}>
              {spotTitle}
            </Text>
            <Text style={styles.subCopy}>
              巡礼アルバムに写真やメモを残そう！
            </Text>

            <Pressable style={styles.ctaBtn} onPress={handleDismiss}>
              <Text style={styles.ctaBtnText}>聖地詳細を見る</Text>
            </Pressable>
          </Animated.View>
        </Pressable>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.58)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  flashLayer: {
    ...StyleSheet.absoluteFill,
    backgroundColor: '#e0f2fe',
  },
  haloRing: {
    position: 'absolute',
    width: 180,
    height: 180,
    borderRadius: 90,
    borderWidth: 5,
  },
  haloSky: { borderColor: '#5bbee4' },
  haloGold: { borderColor: '#facc15' },
  particleBase: {
    position: 'absolute',
    top: 0,
    left: 0,
  },
  touchCatcher: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  card: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: '#ffffff',
    borderRadius: 28,
    paddingVertical: 26,
    paddingHorizontal: 22,
    alignItems: 'center',
    borderWidth: 2,
    borderColor: '#bae6fd',
    shadowColor: '#0284c7',
    shadowOpacity: 0.35,
    shadowRadius: 24,
    elevation: 12,
  },
  crackerEmoji: { fontSize: 48, marginBottom: 8 },
  badge: {
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderRadius: 999,
    marginBottom: 10,
  },
  badgeSelf: {
    backgroundColor: '#fef3c7',
    borderWidth: 1,
    borderColor: '#fcd34d',
  },
  badgeArrived: {
    backgroundColor: '#dcfce7',
    borderWidth: 1,
    borderColor: '#86efac',
  },
  badgeText: { fontSize: 12, fontWeight: '900' },
  badgeSelfText: { color: '#92400e' },
  badgeArrivedText: { color: '#166534' },
  prefText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0369a1',
    marginBottom: 4,
  },
  spotTitle: {
    fontSize: 22,
    fontWeight: '900',
    color: '#0f172a',
    textAlign: 'center',
    lineHeight: 30,
  },
  subCopy: {
    fontSize: 12,
    color: '#64748b',
    fontWeight: '600',
    marginTop: 8,
    textAlign: 'center',
  },
  ctaBtn: {
    marginTop: 18,
    backgroundColor: '#0284c7',
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 999,
    width: '100%',
    alignItems: 'center',
  },
  ctaBtnText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '800',
  },
});
