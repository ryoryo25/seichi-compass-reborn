import {
  formatDistance,
  getVisitStatusBadge,
  RADAR_CIRCLE_RADIUS_METERS,
} from '@seichi/shared';
import { useRouter } from 'expo-router';
import { Fragment, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import MapView, { Circle, Marker } from 'react-native-maps';
import { useApp } from '@/context/AppContext.tsx';

export default function RadarMapScreen() {
  const router = useRouter();
  const { coords, spots, settings, updateSettings } = useApp();
  const [selectedSpotId, setSelectedSpotId] = useState<string | null>(null);
  const selectedSpot = useMemo(
    () =>
      selectedSpotId
        ? (spots.find((s) => s.id === selectedSpotId) ?? null)
        : null,
    [selectedSpotId, spots],
  );

  const toggleMapMode = (mode: 'treasure' | 'standard') => {
    setSelectedSpotId(null);
    void updateSettings({ ...settings, mapMode: mode });
  };

  return (
    <View style={styles.container}>
      {/* モード切替バー（宝探しレーダー vs 通常聖地マップ） */}
      <View style={styles.topOverlay}>
        <View style={styles.modeSwitch}>
          <Pressable
            style={[
              styles.modeBtn,
              settings.mapMode === 'treasure' && styles.modeBtnActive,
            ]}
            onPress={() => toggleMapMode('treasure')}
          >
            <Text
              style={[
                styles.modeBtnText,
                settings.mapMode === 'treasure' && styles.modeBtnTextActive,
              ]}
            >
              🕵️ 宝探しレーダー
            </Text>
          </Pressable>
          <Pressable
            style={[
              styles.modeBtn,
              settings.mapMode === 'standard' && styles.modeBtnActive,
            ]}
            onPress={() => toggleMapMode('standard')}
          >
            <Text
              style={[
                styles.modeBtnText,
                settings.mapMode === 'standard' && styles.modeBtnTextActive,
              ]}
            >
              📍 通常聖地マップ
            </Text>
          </Pressable>
        </View>
        <Text style={styles.legendText}>
          {settings.mapMode === 'treasure'
            ? '宝探しモード：正確なピンは達成済みのみ表示し、未発見は約420mのぼかし円で表示します'
            : '通常マップモード：全聖地の正確なピンを表示（到着しても自力発見バッジは対象外）'}
        </Text>
      </View>

      <MapView
        style={styles.map}
        showsUserLocation
        onPress={(e) => {
          if (e.nativeEvent.action !== 'marker-press') {
            setSelectedSpotId(null);
          }
        }}
        initialRegion={{
          latitude: coords.lat,
          longitude: coords.lng,
          latitudeDelta: 0.045,
          longitudeDelta: 0.045,
        }}
      >
        {spots.slice(0, 180).map((spot) => {
          const showExact =
            spot.isUnlocked ||
            (settings.mapMode === 'standard' &&
              spot.exactLat !== undefined &&
              spot.exactLng !== undefined);

          if (showExact && spot.exactLat !== undefined && spot.exactLng !== undefined) {
            const pinColor =
              spot.visitStatus === 'visited'
                ? '#10b981'
                : spot.visitStatus === 'give_up'
                  ? '#f59e0b'
                  : '#0284c7';
            return (
              <Marker
                key={spot.id}
                coordinate={{
                  latitude: spot.exactLat,
                  longitude: spot.exactLng,
                }}
                pinColor={pinColor}
                title={spot.displayTitle}
                description={`${spot.prefecture}・${formatDistance(spot.distanceMeters)}（${spot.isUnlocked ? 'タップで詳細を開く' : 'タップでコンパス誘導'}）`}
                onPress={() => setSelectedSpotId(spot.id)}
                onCalloutPress={() =>
                  router.push(
                    spot.isUnlocked
                      ? `/spot/${encodeURIComponent(spot.id)}`
                      : `/compass/${encodeURIComponent(spot.id)}`,
                  )
                }
              />
            );
          }

          return (
            <Fragment key={spot.id}>
              <Circle
                center={{
                  latitude: spot.radarLat,
                  longitude: spot.radarLng,
                }}
                radius={RADAR_CIRCLE_RADIUS_METERS}
                fillColor="rgba(14, 165, 233, 0.16)"
                strokeColor="rgba(2, 132, 199, 0.55)"
                strokeWidth={1.5}
              />
              {/* レーダー円の中心は最大340mオフセットされたダミー位置のため、正確なピンと誤認させない半透明エリアラベルを使用 */}
              <Marker
                coordinate={{
                  latitude: spot.radarLat,
                  longitude: spot.radarLng,
                }}
                anchor={{ x: 0.5, y: 0.5 }}
                tracksViewChanges={false}
                onPress={() =>
                  router.push(`/compass/${encodeURIComponent(spot.id)}`)
                }
              >
                <View style={styles.radarAreaBadge}>
                  <Text style={styles.radarAreaBadgeText} numberOfLines={1}>
                    🧭 {spot.displayTitle}
                  </Text>
                </View>
              </Marker>
            </Fragment>
          );
        })}
      </MapView>

      {selectedSpot && (
        <View style={styles.previewCard}>
          <View style={styles.previewHeader}>
            <View style={styles.previewBadges}>
              <Text style={styles.previewPrefBadge}>
                {selectedSpot.prefecture}
              </Text>
              {(() => {
                const badge = getVisitStatusBadge(
                  selectedSpot.visitStatus,
                  selectedSpot.selfDiscovered,
                );
                return (
                  <View
                    style={[
                      styles.previewStatusBadge,
                      { backgroundColor: badge.bg },
                    ]}
                  >
                    <Text
                      style={[styles.previewStatusText, { color: badge.fg }]}
                    >
                      {badge.text}
                    </Text>
                  </View>
                );
              })()}
              <Text style={styles.previewDistText}>
                {formatDistance(selectedSpot.distanceMeters)}
              </Text>
            </View>
            <Pressable
              onPress={() => setSelectedSpotId(null)}
              hitSlop={8}
              accessibilityLabel="プレビューを閉じる"
            >
              <Text style={styles.previewCloseText}>×</Text>
            </Pressable>
          </View>

          <Text style={styles.previewTitle} numberOfLines={2}>
            {selectedSpot.displayTitle}
          </Text>

          <View style={styles.previewActions}>
            {selectedSpot.isUnlocked ? (
              <>
                <Pressable
                  style={styles.previewPrimaryBtn}
                  onPress={() =>
                    router.push(
                      `/spot/${encodeURIComponent(selectedSpot.id)}`,
                    )
                  }
                >
                  <Text style={styles.previewPrimaryBtnText}>詳細を見る</Text>
                </Pressable>
                <Pressable
                  style={styles.previewSecondaryBtn}
                  onPress={() =>
                    router.push(
                      `/compass/${encodeURIComponent(selectedSpot.id)}?forceCompass=1`,
                    )
                  }
                >
                  <Text style={styles.previewSecondaryBtnText}>🧭 コンパス</Text>
                </Pressable>
              </>
            ) : (
              <Pressable
                style={styles.previewPrimaryBtn}
                onPress={() =>
                  router.push(`/compass/${encodeURIComponent(selectedSpot.id)}`)
                }
              >
                <Text style={styles.previewPrimaryBtnText}>
                  🧭 コンパスで探索
                </Text>
              </Pressable>
            )}
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  map: { flex: 1 },
  topOverlay: {
    backgroundColor: '#ffffff',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
  },
  modeSwitch: {
    flexDirection: 'row',
    backgroundColor: '#f1f5f9',
    borderRadius: 10,
    padding: 3,
  },
  modeBtn: {
    flex: 1,
    paddingVertical: 7,
    alignItems: 'center',
    borderRadius: 8,
  },
  modeBtnActive: { backgroundColor: '#0284c7' },
  modeBtnText: { fontSize: 12, fontWeight: '700', color: '#475569' },
  modeBtnTextActive: { color: '#ffffff' },
  legendText: {
    marginTop: 6,
    fontSize: 11,
    color: '#64748b',
    textAlign: 'center',
  },
  radarAreaBadge: {
    backgroundColor: 'rgba(2, 132, 199, 0.86)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#ffffff',
    maxWidth: 150,
  },
  radarAreaBadgeText: {
    color: '#ffffff',
    fontSize: 10,
    fontWeight: '800',
  },
  previewCard: {
    position: 'absolute',
    left: 14,
    right: 14,
    bottom: 16,
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: '#e0f2fe',
    shadowColor: '#0f172a',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.14,
    shadowRadius: 12,
    elevation: 8,
  },
  previewHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  previewBadges: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  previewPrefBadge: {
    fontSize: 11,
    fontWeight: '800',
    color: '#0369a1',
    backgroundColor: '#e0f2fe',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  previewStatusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  previewStatusText: { fontSize: 11, fontWeight: '800' },
  previewDistText: { fontSize: 12, fontWeight: '800', color: '#0284c7' },
  previewCloseText: {
    fontSize: 20,
    fontWeight: '700',
    color: '#64748b',
    paddingHorizontal: 4,
    lineHeight: 22,
  },
  previewTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0f172a',
    marginBottom: 10,
  },
  previewActions: { flexDirection: 'row', gap: 8 },
  previewPrimaryBtn: {
    flex: 1,
    backgroundColor: '#0284c7',
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  previewPrimaryBtnText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '800',
  },
  previewSecondaryBtn: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#bae6fd',
    backgroundColor: '#f0f9ff',
    alignItems: 'center',
  },
  previewSecondaryBtnText: {
    color: '#0369a1',
    fontSize: 13,
    fontWeight: '800',
  },
});
