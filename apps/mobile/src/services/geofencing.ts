import {
  type ExplorerSettings,
  haversineDistanceMeters,
  type MaskedSpotSummary,
  RADAR_MAX_OFFSET_METERS,
} from '@seichi/shared';
import { File, Paths } from 'expo-file-system';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { mobileApi } from '../api/client.ts';

export const GEOFENCE_TASK_NAME = 'SEICHI_OS_GEOFENCING_TASK';
export const OUT_AND_ABOUT_TASK_NAME = 'SEICHI_OUT_AND_ABOUT_TASK';

const COOLDOWN_STORE_KEY = 'seichi_notify_cooldown_v3';
const GLOBAL_NOTIFY_TS_KEY = 'seichi_global_notify_ts_v1';
const SETTINGS_CACHE_KEY = 'seichi_bg_settings_v1';
const REFRESH_REGION_ID = '__SEICHI_REFRESH_BOUNDARY__';

const GLOBAL_NOTIFY_MIN_INTERVAL_MS = 30 * 60 * 1000;
const SPATIAL_DEDUP_METERS = 300;
const MAX_GEOFENCE_REGIONS = 12;

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

async function readJsonFromStore<T>(key: string, fallback: T): Promise<T> {
  try {
    const file = new File(Paths.document, `${key}.json`);
    if (!file.exists) return fallback;
    const raw = await file.text();
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function writeJsonToStore(key: string, value: unknown): Promise<void> {
  try {
    const file = new File(Paths.document, `${key}.json`);
    if (!file.exists) {
      file.create({ intermediates: true, overwrite: true });
    }
    await file.write(JSON.stringify(value));
  } catch {
    // Ignore storage errors in simulator
  }
}

async function canSendGlobalNotification(): Promise<boolean> {
  const lastGlobal = await readJsonFromStore<number>(GLOBAL_NOTIFY_TS_KEY, 0);
  return Date.now() - lastGlobal >= GLOBAL_NOTIFY_MIN_INTERVAL_MS;
}

function pruneExpiredCooldowns(
  map: Record<string, number>,
  cooldownHours: number,
  nowMin: number,
): Record<string, number> {
  const cooldownMin = Math.max(1, cooldownHours) * 60;
  const activeEntries = Object.entries(map)
    .filter(([, tsMin]) => typeof tsMin === 'number' && nowMin - tsMin < cooldownMin)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 500);
  return Object.fromEntries(activeEntries);
}

async function getCooldownMap(
  cooldownHours: number,
): Promise<Record<string, number>> {
  const raw = await readJsonFromStore<Record<string, number>>(
    COOLDOWN_STORE_KEY,
    {},
  );
  const nowMin = Math.floor(Date.now() / 60_000);
  return pruneExpiredCooldowns(raw, cooldownHours, nowMin);
}

function isKeyOffCooldown(
  map: Record<string, number>,
  key: string,
  cooldownHours: number,
  nowMin: number,
): boolean {
  const lastMin = map[key];
  if (lastMin === undefined) return true;
  const cooldownMin = Math.max(1, cooldownHours) * 60;
  return nowMin - lastMin >= cooldownMin;
}

async function markNotifiedForArea(
  candidates: MaskedSpotSummary[],
  cooldownHours: number,
): Promise<void> {
  const nowMs = Date.now();
  const nowMin = Math.floor(nowMs / 60_000);
  await writeJsonToStore(GLOBAL_NOTIFY_TS_KEY, nowMs);

  const map = await getCooldownMap(cooldownHours);
  for (const c of candidates) {
    map[c.id] = nowMin;
  }
  const pruned = pruneExpiredCooldowns(map, cooldownHours, nowMin);
  await writeJsonToStore(COOLDOWN_STORE_KEY, pruned);
}

async function scheduleAggregatedProximityPush(
  candidates: MaskedSpotSummary[],
): Promise<void> {
  if (candidates.length === 0) return;
  const nearest = candidates[0]!;
  const distText = `残り約${Math.round(nearest.distanceMeters)}m`;

  if (candidates.length === 1) {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: '🧭 近くに未訪問の聖地が1件あります！',
        body: `『${nearest.displayTitle}』（${distText}）コンパスで探索しましょう`,
        data: { spotId: nearest.id },
        sound: 'default',
      },
      trigger: null,
    });
    return;
  }

  await Notifications.scheduleNotificationAsync({
    content: {
      title: `🧭 近くに未訪問の聖地が${candidates.length}件あります！`,
      body: `最寄り『${nearest.displayTitle}』（${distText}）ほか。探索リストを確認しましょう`,
      data: { action: 'open_explore', spotId: nearest.id },
      sound: 'default',
    },
    trigger: null,
  });
}

async function findAndNotifyNearbySpots(
  lat: number,
  lng: number,
  settings: ExplorerSettings,
): Promise<void> {
  if (!(await canSendGlobalNotification())) return;

  const nowMin = Math.floor(Date.now() / 60_000);
  const cooldownMap = await getCooldownMap(settings.notificationCooldownHours);

  const { spots } = await mobileApi.searchSpots({
    lat,
    lng,
    members:
      settings.notificationMembers.length > 0
        ? settings.notificationMembers
        : undefined,
    notificationMembers:
      settings.notificationMembers.length > 0
        ? settings.notificationMembers
        : undefined,
    limit: 80,
    excludeUnlocked: true,
    maskLevel: settings.maskLevel,
    tagVisibility: settings.tagVisibility,
    mapMode: 'treasure',
  });

  const candidates = spots.filter(
    (s) =>
      !s.isUnlocked &&
      s.matchesNotificationMembers !== false &&
      s.distanceMeters <= settings.notificationRadiusMeters &&
      isKeyOffCooldown(
        cooldownMap,
        s.id,
        settings.notificationCooldownHours,
        nowMin,
      ),
  );

  if (candidates.length === 0) return;

  await markNotifiedForArea(
    candidates,
    settings.notificationCooldownHours,
  );
  await scheduleAggregatedProximityPush(candidates);
}

// 1. OSジオフェンス監視タスク（省電力モード: 密集エリアを空間間引きした最大12件＋更新境界1件）
if (!TaskManager.isTaskDefined(GEOFENCE_TASK_NAME)) {
  TaskManager.defineTask(GEOFENCE_TASK_NAME, async ({ data, error }) => {
    if (error || !data) return;
    const event = data as {
      eventType: Location.GeofencingEventType;
      region: Location.LocationRegion;
    };

    const settings = await readJsonFromStore<ExplorerSettings | null>(
      SETTINGS_CACHE_KEY,
      null,
    );
    if (!settings || settings.notificationMode === 'off') return;

    const regionId = event.region.identifier;
    if (!regionId) return;

    // 外周2.5kmの境界を出たら最寄り未訪問スポットを再計算・再登録
    if (
      regionId === REFRESH_REGION_ID &&
      event.eventType === Location.GeofencingEventType.Exit
    ) {
      try {
        const pos = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
        const { spots } = await mobileApi.searchSpots({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          members:
            settings.notificationMembers.length > 0
              ? settings.notificationMembers
              : undefined,
          notificationMembers:
            settings.notificationMembers.length > 0
              ? settings.notificationMembers
              : undefined,
          limit: 60,
          excludeUnlocked: true,
          maskLevel: settings.maskLevel,
          tagVisibility: settings.tagVisibility,
          mapMode: 'treasure',
        });
        await registerPowerSaveRegions(
          pos.coords.latitude,
          pos.coords.longitude,
          spots,
          settings,
        );
      } catch {
        // Ignore transient network errors in background
      }
      return;
    }

    if (event.eventType === Location.GeofencingEventType.Enter) {
      try {
        const pos =
          (await Location.getLastKnownPositionAsync({
            maxAge: 60_000,
            requiredAccuracy: 100,
          })) ??
          (await Location.getCurrentPositionAsync({
            accuracy: Location.Accuracy.Balanced,
          }));
        if (!pos) return;
        await findAndNotifyNearbySpots(
          pos.coords.latitude,
          pos.coords.longitude,
          settings,
        );
      } catch {
        // Ignore transient network errors in background
      }
    }
  });
}

// 2. お出かけ中モード（移動連動バックグラウンド測位タスク）
if (!TaskManager.isTaskDefined(OUT_AND_ABOUT_TASK_NAME)) {
  TaskManager.defineTask(OUT_AND_ABOUT_TASK_NAME, async ({ data, error }) => {
    if (error || !data) return;
    const { locations } = data as { locations?: Location.LocationObject[] };
    const latest = locations?.[locations.length - 1];
    if (!latest) return;

    const settings = await readJsonFromStore<ExplorerSettings | null>(
      SETTINGS_CACHE_KEY,
      null,
    );
    if (!settings || settings.notificationMode !== 'out_and_about') return;

    try {
      await findAndNotifyNearbySpots(
        latest.coords.latitude,
        latest.coords.longitude,
        settings,
      );
    } catch {
      // Ignore offline errors in background
    }
  });
}

async function registerPowerSaveRegions(
  userLat: number,
  userLng: number,
  spots: MaskedSpotSummary[],
  settings: ExplorerSettings,
): Promise<void> {
  const unvisitedAll = spots.filter(
    (s) => !s.isUnlocked && s.matchesNotificationMembers !== false,
  );

  // 都内等の密集エリアで連続ジオフェンス発火を防ぐため、300m以内のスポットは代表点1つに間引く
  const thinned: MaskedSpotSummary[] = [];
  for (const s of unvisitedAll) {
    const tooClose = thinned.some(
      (kept) =>
        haversineDistanceMeters(
          kept.radarLat,
          kept.radarLng,
          s.radarLat,
          s.radarLng,
        ) < SPATIAL_DEDUP_METERS,
    );
    if (!tooClose) {
      thinned.push(s);
      if (thinned.length >= MAX_GEOFENCE_REGIONS) break;
    }
  }

  // radarLat/radarLngは真の座標から最大 RADAR_MAX_OFFSET_METERS (340m) オフセットされているため、
  // 340m + 通知半径 のジオフェンスを張ることで正確な座標を端末へ一切漏洩させずに接近検知を保証する
  const safeGeofenceRadius = Math.max(
    550,
    RADAR_MAX_OFFSET_METERS + settings.notificationRadiusMeters,
  );

  const regions: Location.LocationRegion[] = thinned.map((s) => ({
    identifier: s.id,
    latitude: s.radarLat,
    longitude: s.radarLng,
    radius: safeGeofenceRadius,
    notifyOnEnter: true,
    notifyOnExit: false,
  }));

  regions.push({
    identifier: REFRESH_REGION_ID,
    latitude: userLat,
    longitude: userLng,
    radius: 2500,
    notifyOnEnter: false,
    notifyOnExit: true,
  });

  await Location.startGeofencingAsync(GEOFENCE_TASK_NAME, regions);
}

/**
 * ユーザーの通知設定（OFF / 省電力エリア通知 / お出かけ中モード）に合わせてバックグラウンド監視を同期
 * ※ UIフィルタ結果に依存せず、現在地周辺の未訪問スポットを直接検索して登録する
 */
export async function syncBackgroundProximityMonitoring(params: {
  settings: ExplorerSettings;
  userLat: number;
  userLng: number;
  promptPermissions?: boolean;
}): Promise<{ active: boolean; reason?: string }> {
  await writeJsonToStore(SETTINGS_CACHE_KEY, params.settings);

  const hasGeofence = await Location.hasStartedGeofencingAsync(
    GEOFENCE_TASK_NAME,
  ).catch(() => false);
  const hasOutAndAbout = await Location.hasStartedLocationUpdatesAsync(
    OUT_AND_ABOUT_TASK_NAME,
  ).catch(() => false);

  if (params.settings.notificationMode === 'off') {
    if (hasGeofence) {
      await Location.stopGeofencingAsync(GEOFENCE_TASK_NAME).catch(() => {});
    }
    if (hasOutAndAbout) {
      await Location.stopLocationUpdatesAsync(OUT_AND_ABOUT_TASK_NAME).catch(
        () => {},
      );
    }
    return { active: false };
  }

  const notifPerm = params.promptPermissions
    ? await Notifications.requestPermissionsAsync()
    : await Notifications.getPermissionsAsync();
  if (notifPerm.status !== 'granted') {
    return { active: false, reason: '通知権限が未許可（設定から有効化可能）' };
  }

  const fgPerm = params.promptPermissions
    ? await Location.requestForegroundPermissionsAsync()
    : await Location.getForegroundPermissionsAsync();
  if (fgPerm.status !== 'granted') {
    return { active: false, reason: '位置情報権限が許可されていません' };
  }

  const bgPerm = params.promptPermissions
    ? await Location.requestBackgroundPermissionsAsync()
    : await Location.getBackgroundPermissionsAsync();
  if (bgPerm.status !== 'granted') {
    return {
      active: false,
      reason: 'バックグラウンド位置情報（「常に許可」）が未設定です',
    };
  }

  if (params.settings.notificationMode === 'power_save') {
    if (hasOutAndAbout) {
      await Location.stopLocationUpdatesAsync(OUT_AND_ABOUT_TASK_NAME).catch(
        () => {},
      );
    }
    const { spots } = await mobileApi
      .searchSpots({
        lat: params.userLat,
        lng: params.userLng,
        members:
          params.settings.notificationMembers.length > 0
            ? params.settings.notificationMembers
            : undefined,
        notificationMembers:
          params.settings.notificationMembers.length > 0
            ? params.settings.notificationMembers
            : undefined,
        limit: 60,
        excludeUnlocked: true,
        maskLevel: params.settings.maskLevel,
        tagVisibility: params.settings.tagVisibility,
        mapMode: 'treasure',
      })
      .catch(() => ({ spots: [] as MaskedSpotSummary[] }));

    if (spots.length > 0) {
      await registerPowerSaveRegions(
        params.userLat,
        params.userLng,
        spots,
        params.settings,
      );
    }
    return { active: true };
  }

  // out_and_about モード
  if (hasGeofence) {
    await Location.stopGeofencingAsync(GEOFENCE_TASK_NAME).catch(() => {});
  }
  await Location.startLocationUpdatesAsync(OUT_AND_ABOUT_TASK_NAME, {
    accuracy: Location.Accuracy.Balanced,
    distanceInterval: 150,
    deferredUpdatesInterval: 60_000,
    showsBackgroundLocationIndicator: true,
    foregroundService: {
      notificationTitle: '聖地コンパス お出かけ中モード稼働中',
      notificationBody: '近くの未訪問聖地を探索しています🧭',
      notificationColor: '#0284c7',
    },
  });
  return { active: true };
}
