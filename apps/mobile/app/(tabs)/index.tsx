import {
  formatDistance,
  getVisitStatusBadge,
  HINATAZAKA_MEMBERS,
  MEDIA_CATEGORY_META,
  type MaskedSpotSummary,
  type MediaCategory,
} from '@seichi/shared';
import * as Location from 'expo-location';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useApp } from '@/context/AppContext.tsx';

const MEDIA_KEYS = Object.keys(MEDIA_CATEGORY_META) as MediaCategory[];

export default function ExploreListScreen() {
  const router = useRouter();
  const {
    meta,
    visits,
    spots,
    loadingSpots,
    usingRealGps,
    selectedMember,
    setSelectedMember,
    selectedMedia,
    setSelectedMedia,
    selectedPrefecture,
    setSelectedPrefecture,
    onlyUnvisited,
    setOnlyUnvisited,
    tagQuery,
    setTagQuery,
    nearbySummary,
    dismissNearbyBanner,
    refreshGpsLocation,
    refreshSpots,
  } = useApp();

  const visitList = Object.values(visits);
  const visitedCount = visitList.filter((v) => v.status === 'visited').length;
  const selfDiscoveredCount = visitList.filter((v) => v.selfDiscovered).length;

  const [deviceHeadingDeg, setDeviceHeadingDeg] = useState<number | null>(null);
  const lastHeadingRef = useRef<{ deg: number; ts: number }>({ deg: 0, ts: 0 });

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      let sub: Location.LocationSubscription | null = null;
      void (async () => {
        const perm = await Location.getForegroundPermissionsAsync().catch(
          () => null,
        );
        if (cancelled || !perm || perm.status !== 'granted') return;
        const nextSub = await Location.watchHeadingAsync((heading) => {
          const raw =
            heading.trueHeading >= 0 ? heading.trueHeading : heading.magHeading;
          if (!Number.isFinite(raw)) return;
          const deg = ((raw % 360) + 360) % 360;
          const now = Date.now();
          let diff = Math.abs(deg - lastHeadingRef.current.deg);
          if (diff > 180) diff = 360 - diff;
          if (
            lastHeadingRef.current.ts === 0 ||
            (diff >= 6 && now - lastHeadingRef.current.ts >= 150)
          ) {
            lastHeadingRef.current = { deg, ts: now };
            setDeviceHeadingDeg(deg);
          }
        }).catch(() => null);
        if (cancelled) {
          nextSub?.remove();
          return;
        }
        sub = nextSub;
      })();
      return () => {
        cancelled = true;
        sub?.remove();
      };
    }, []),
  );

  const displayedSpots = useMemo(() => {
    return onlyUnvisited
      ? spots.filter((s) => s.visitStatus === 'unvisited')
      : spots;
  }, [spots, onlyUnvisited]);

  const renderSpotItem = ({ item }: { item: MaskedSpotSummary }) => {
    const statusBadge = getVisitStatusBadge(
      item.visitStatus,
      item.selfDiscovered,
    );

    return (
      <Pressable
        style={styles.card}
        onPress={() =>
          router.push(
            item.isUnlocked
              ? `/spot/${encodeURIComponent(item.id)}`
              : `/compass/${encodeURIComponent(item.id)}`,
          )
        }
      >
        <View style={styles.cardHeader}>
          <View style={styles.prefRow}>
            <Text style={styles.prefBadge}>{item.prefecture}</Text>
            <View
              style={[styles.statusBadge, { backgroundColor: statusBadge.bg }]}
            >
              <Text style={[styles.statusText, { color: statusBadge.fg }]}>
                {statusBadge.text}
              </Text>
            </View>
            {item.episodeCount > 1 && (
              <Text style={styles.multiSceneBadge}>
                🎬 {item.episodeCount}シーン
              </Text>
            )}
          </View>
          <View style={styles.compassPill}>
            <Text
              style={[
                styles.arrowIcon,
                {
                  transform: [
                    {
                      rotate: `${
                        deviceHeadingDeg !== null
                          ? (item.bearingDeg - deviceHeadingDeg + 360) % 360
                          : item.bearingDeg
                      }deg`,
                    },
                  ],
                },
              ]}
            >
              ↑
            </Text>
            <Text style={styles.distanceText}>
              {formatDistance(item.distanceMeters)}
            </Text>
          </View>
        </View>

        <Text style={styles.spotTitle}>{item.displayTitle}</Text>

        <View style={styles.tagWrap}>
          {item.visibleMediaCategories.map((cat) => (
            <View
              key={cat}
              style={[
                styles.mediaChip,
                { borderColor: MEDIA_CATEGORY_META[cat].color },
              ]}
            >
              <Text
                style={[
                  styles.mediaChipText,
                  { color: MEDIA_CATEGORY_META[cat].color },
                ]}
              >
                {MEDIA_CATEGORY_META[cat].shortLabel}
              </Text>
            </View>
          ))}
          {item.visibleMembers.slice(0, 4).map((m) => (
            <View key={m} style={styles.memberChip}>
              <Text style={styles.memberChipText}>{m}</Text>
            </View>
          ))}
        </View>
      </Pressable>
    );
  };

  return (
    <View style={styles.container}>
      {/* 上部サマリーバー */}
      <View style={styles.summaryBar}>
        <View>
          <Text style={styles.summaryTitle}>
            収録聖地 {meta?.totalSpots?.toLocaleString() ?? '---'} 箇所
          </Text>
          <Text style={styles.summarySub}>
            訪問済 {visitedCount} / 自力発見 {selfDiscoveredCount} ・{' '}
            {usingRealGps ? '📡 現在地GPS連動' : '📍 デモ基準位置'}
          </Text>
        </View>
        <Pressable style={styles.gpsBtn} onPress={() => void refreshGpsLocation()}>
          <Text style={styles.gpsBtnText}>現在地更新</Text>
        </Pressable>
      </View>

      {/* フォアグラウンド近接バナー（#9, #19） */}
      {nearbySummary && (
        <View style={styles.nearbyBanner}>
          <Pressable
            style={{ flex: 1 }}
            onPress={() => {
              const target = nearbySummary.nearest;
              const count = nearbySummary.count;
              dismissNearbyBanner();
              if (count === 1) {
                router.push(`/compass/${encodeURIComponent(target.id)}`);
              }
            }}
          >
            <Text style={styles.nearbyBannerTitle}>
              {nearbySummary.count === 1
                ? '🧭 近くに未訪問の聖地が1件あります！'
                : `🧭 近くに未訪問の聖地が${nearbySummary.count}件あります！`}
            </Text>
            <Text style={styles.nearbyBannerBody}>
              {nearbySummary.count === 1
                ? `『${nearbySummary.nearest.displayTitle}』（残り ${formatDistance(nearbySummary.nearest.distanceMeters)}）タップで探索`
                : `最寄り『${nearbySummary.nearest.displayTitle}』（残り ${formatDistance(nearbySummary.nearest.distanceMeters)}）ほか`}
            </Text>
          </Pressable>
          <Pressable onPress={dismissNearbyBanner} style={styles.nearbyCloseBtn}>
            <Text style={styles.nearbyCloseText}>閉じる</Text>
          </Pressable>
        </View>
      )}

      {/* キーワード・フィルタ */}
      <View style={styles.filterBox}>
        <View style={styles.searchRow}>
          <TextInput
            style={[styles.searchInput, { flex: 1 }]}
            placeholder="番組名・楽曲・ハッシュタグで絞り込み..."
            placeholderTextColor="#94a3b8"
            value={tagQuery}
            onChangeText={setTagQuery}
          />
          <Pressable
            style={[
              styles.unvisitedToggle,
              onlyUnvisited && styles.unvisitedToggleActive,
            ]}
            onPress={() => setOnlyUnvisited(!onlyUnvisited)}
          >
            <Text
              style={[
                styles.unvisitedToggleText,
                onlyUnvisited && styles.unvisitedToggleTextActive,
              ]}
            >
              未発見のみ
            </Text>
          </Pressable>
        </View>

        {/* メディア種別チップ */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipScroll}
        >
          <Pressable
            style={[
              styles.filterChip,
              selectedMedia === '' && styles.filterChipActive,
            ]}
            onPress={() => setSelectedMedia('')}
          >
            <Text
              style={[
                styles.filterChipText,
                selectedMedia === '' && styles.filterChipTextActive,
              ]}
            >
              全メディア
            </Text>
          </Pressable>
          {MEDIA_KEYS.map((cat) => {
            const active = selectedMedia === cat;
            return (
              <Pressable
                key={cat}
                style={[styles.filterChip, active && styles.filterChipActive]}
                onPress={() => setSelectedMedia(active ? '' : cat)}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    active && styles.filterChipTextActive,
                  ]}
                >
                  {MEDIA_CATEGORY_META[cat].shortLabel}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {/* 都道府県絞り込みチップ（#17 Web版と統一） */}
        {meta?.prefectures && meta.prefectures.length > 0 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipScroll}
          >
            <Pressable
              style={[
                styles.filterChip,
                selectedPrefecture === '' && styles.filterChipActive,
              ]}
              onPress={() => setSelectedPrefecture('')}
            >
              <Text
                style={[
                  styles.filterChipText,
                  selectedPrefecture === '' && styles.filterChipTextActive,
                ]}
              >
                🗾 全国
              </Text>
            </Pressable>
            {meta.prefectures.map((p) => {
              const active = selectedPrefecture === p.prefecture;
              return (
                <Pressable
                  key={p.prefecture}
                  style={[styles.filterChip, active && styles.filterChipActive]}
                  onPress={() =>
                    setSelectedPrefecture(active ? '' : p.prefecture)
                  }
                >
                  <Text
                    style={[
                      styles.filterChipText,
                      active && styles.filterChipTextActive,
                    ]}
                  >
                    {p.prefecture} ({p.totalSpots})
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        )}

        {/* メンバー絞り込みチップ */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipScroll}
        >
          <Pressable
            style={[
              styles.filterChip,
              selectedMember === '' && styles.filterChipActive,
            ]}
            onPress={() => setSelectedMember('')}
          >
            <Text
              style={[
                styles.filterChipText,
                selectedMember === '' && styles.filterChipTextActive,
              ]}
            >
              全メンバー
            </Text>
          </Pressable>
          {HINATAZAKA_MEMBERS.map((m) => {
            const active = selectedMember === m.name;
            return (
              <Pressable
                key={m.id}
                style={[styles.filterChip, active && styles.filterChipActive]}
                onPress={() => setSelectedMember(active ? '' : m.name)}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    active && styles.filterChipTextActive,
                  ]}
                >
                  {m.name}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {loadingSpots && displayedSpots.length === 0 ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color="#0284c7" />
          <Text style={styles.loadingText}>近くの聖地をスキャン中...</Text>
        </View>
      ) : (
        <FlatList
          data={displayedSpots}
          extraData={deviceHeadingDeg}
          keyExtractor={(item) => item.id}
          renderItem={renderSpotItem}
          refreshing={loadingSpots}
          onRefresh={() => void refreshSpots()}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            <View style={styles.centerBox}>
              <Text style={styles.emptyText}>
                条件に一致する聖地が見つかりませんでした
              </Text>
            </View>
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  summaryBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: '#e0f2fe',
    borderBottomWidth: 1,
    borderBottomColor: '#bae6fd',
  },
  summaryTitle: { fontSize: 14, fontWeight: '800', color: '#0c4a6e' },
  summarySub: { fontSize: 12, color: '#0369a1', marginTop: 2 },
  gpsBtn: {
    backgroundColor: '#0284c7',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
  },
  gpsBtnText: { color: '#ffffff', fontSize: 12, fontWeight: '700' },
  nearbyBanner: {
    backgroundColor: '#0284c7',
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  nearbyBannerTitle: { color: '#e0f2fe', fontSize: 11, fontWeight: '800' },
  nearbyBannerBody: { color: '#ffffff', fontSize: 13, fontWeight: '900', marginTop: 2 },
  nearbyCloseBtn: { paddingHorizontal: 8, paddingVertical: 4 },
  nearbyCloseText: { color: '#e0f2fe', fontSize: 11, fontWeight: '700' },
  filterBox: {
    backgroundColor: '#ffffff',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 12,
    marginBottom: 6,
  },
  searchInput: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#f1f5f9',
    fontSize: 13,
    color: '#0f172a',
  },
  unvisitedToggle: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#f1f5f9',
  },
  unvisitedToggleActive: { backgroundColor: '#0284c7' },
  unvisitedToggleText: { fontSize: 11, fontWeight: '700', color: '#334155' },
  unvisitedToggleTextActive: { color: '#ffffff' },
  chipScroll: { paddingHorizontal: 12, paddingVertical: 3, gap: 6 },
  filterChip: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: '#f1f5f9',
    marginRight: 6,
  },
  filterChipActive: { backgroundColor: '#0284c7' },
  filterChipText: { fontSize: 12, color: '#334155', fontWeight: '600' },
  filterChipTextActive: { color: '#ffffff' },
  listContent: { padding: 12, gap: 10 },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    marginBottom: 10,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  prefRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  prefBadge: {
    fontSize: 11,
    fontWeight: '700',
    color: '#0369a1',
    backgroundColor: '#f0f9ff',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  statusBadge: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6 },
  statusText: { fontSize: 11, fontWeight: '700' },
  multiSceneBadge: {
    fontSize: 11,
    fontWeight: '600',
    color: '#6366f1',
  },
  compassPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#0c4a6e',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    gap: 4,
  },
  arrowIcon: { color: '#38bdf8', fontSize: 13, fontWeight: '900' },
  distanceText: { color: '#ffffff', fontSize: 12, fontWeight: '800' },
  spotTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0f172a',
    marginTop: 8,
    letterSpacing: 0.4,
  },
  tagWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 8,
  },
  mediaChip: {
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  mediaChipText: { fontSize: 11, fontWeight: '700' },
  memberChip: {
    backgroundColor: '#f0f9ff',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  memberChipText: { fontSize: 11, color: '#0369a1', fontWeight: '600' },
  centerBox: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 32 },
  loadingText: { marginTop: 10, color: '#64748b', fontSize: 13 },
  emptyText: { color: '#64748b', fontSize: 14 },
});
