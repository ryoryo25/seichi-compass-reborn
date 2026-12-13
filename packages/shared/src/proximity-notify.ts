import type { MaskedSpotSummary } from './schemas.ts';

export const GLOBAL_NOTIFY_MIN_INTERVAL_MS = 30 * 60 * 1000;

export interface ProximityNotifyState {
  lastGlobalTsMs: number;
  cooldownMap: Record<string, number>;
}

export function pruneExpiredCooldownMap(
  map: Record<string, number>,
  cooldownHours: number,
  nowMin: number,
): Record<string, number> {
  const cooldownMin = Math.max(1, cooldownHours) * 60;
  const activeEntries = Object.entries(map)
    .filter(
      ([, tsMin]) =>
        typeof tsMin === 'number' &&
        Number.isFinite(tsMin) &&
        nowMin - tsMin < cooldownMin,
    )
    .sort((a, b) => b[1] - a[1])
    .slice(0, 500);
  return Object.fromEntries(activeEntries);
}

export function isSpotOffCooldown(
  map: Record<string, number>,
  spotId: string,
  cooldownHours: number,
  nowMin: number,
): boolean {
  const lastMin = map[spotId];
  if (lastMin === undefined) return true;
  const cooldownMin = Math.max(1, cooldownHours) * 60;
  return nowMin - lastMin >= cooldownMin;
}

export function filterNotifiableSpots<T extends MaskedSpotSummary>(
  spots: readonly T[],
  options: {
    cooldownMap: Record<string, number>;
    cooldownHours: number;
    radiusMeters: number;
    nowMin: number;
  },
): T[] {
  return spots.filter(
    (s) =>
      !s.isUnlocked &&
      s.visitStatus === 'unvisited' &&
      s.matchesNotificationMembers !== false &&
      s.distanceMeters <= options.radiusMeters &&
      isSpotOffCooldown(
        options.cooldownMap,
        s.id,
        options.cooldownHours,
        options.nowMin,
      ),
  );
}

export interface ProximityNotificationCoordinatorDeps {
  minIntervalMs?: number;
  readState: () => Promise<ProximityNotifyState>;
  writeState: (state: ProximityNotifyState) => Promise<void>;
  now?: () => number;
}

export type ProximityNotifyOutcome =
  | { sent: true; count: number }
  | {
      sent: false;
      count: 0;
      reason: 'in_flight' | 'global_cooldown' | 'no_candidates';
    };

function mergeCooldownMaps(
  a: Record<string, number>,
  b: Record<string, number>,
): Record<string, number> {
  const merged: Record<string, number> = { ...a };
  for (const [key, val] of Object.entries(b)) {
    if (typeof val === 'number' && Number.isFinite(val)) {
      merged[key] = Math.max(merged[key] ?? -Infinity, val);
    }
  }
  return merged;
}

export function createProximityNotificationCoordinator(
  deps: ProximityNotificationCoordinatorDeps,
) {
  const minIntervalMs = deps.minIntervalMs ?? GLOBAL_NOTIFY_MIN_INTERVAL_MS;
  const now = deps.now ?? (() => Date.now());

  let inFlight = false;
  let memoryState: ProximityNotifyState = {
    lastGlobalTsMs: 0,
    cooldownMap: {},
  };

  async function loadMergedState(
    cooldownHours: number,
    nowMin: number,
  ): Promise<ProximityNotifyState> {
    let diskState: ProximityNotifyState = {
      lastGlobalTsMs: 0,
      cooldownMap: {},
    };
    try {
      const loaded = await deps.readState();
      if (loaded && typeof loaded === 'object') {
        diskState = {
          lastGlobalTsMs:
            typeof loaded.lastGlobalTsMs === 'number' &&
            Number.isFinite(loaded.lastGlobalTsMs)
              ? loaded.lastGlobalTsMs
              : 0,
          cooldownMap:
            loaded.cooldownMap && typeof loaded.cooldownMap === 'object'
              ? loaded.cooldownMap
              : {},
        };
      }
    } catch {
      // Ignore read failures and rely on in-memory cache
    }

    const mergedCooldown = pruneExpiredCooldownMap(
      mergeCooldownMaps(diskState.cooldownMap, memoryState.cooldownMap),
      cooldownHours,
      nowMin,
    );
    const lastGlobalTsMs = Math.max(
      memoryState.lastGlobalTsMs,
      diskState.lastGlobalTsMs,
    );

    memoryState = {
      lastGlobalTsMs,
      cooldownMap: mergedCooldown,
    };
    return memoryState;
  }

  return {
    async tryNotify<T extends MaskedSpotSummary>(params: {
      radiusMeters: number;
      cooldownHours: number;
      fetchSpots: () => Promise<T[]>;
      sendNotification: (candidates: T[]) => Promise<void>;
    }): Promise<ProximityNotifyOutcome> {
      if (inFlight) {
        return { sent: false, count: 0, reason: 'in_flight' };
      }
      inFlight = true;

      try {
        const startMs = now();
        const startMin = Math.floor(startMs / 60_000);
        const initialState = await loadMergedState(
          params.cooldownHours,
          startMin,
        );

        if (startMs - initialState.lastGlobalTsMs < minIntervalMs) {
          return { sent: false, count: 0, reason: 'global_cooldown' };
        }

        const spots = await params.fetchSpots();

        // fetchSpots() 待機中に外部（フォアグラウンド等）から状態更新があった場合を反映するため最新状態をマージ
        const checkMs = now();
        const checkMin = Math.floor(checkMs / 60_000);
        const latestState = await loadMergedState(
          params.cooldownHours,
          checkMin,
        );

        if (checkMs - latestState.lastGlobalTsMs < minIntervalMs) {
          return { sent: false, count: 0, reason: 'global_cooldown' };
        }

        const candidates = filterNotifiableSpots(spots, {
          cooldownMap: latestState.cooldownMap,
          cooldownHours: params.cooldownHours,
          radiusMeters: params.radiusMeters,
          nowMin: checkMin,
        });

        if (candidates.length === 0) {
          return { sent: false, count: 0, reason: 'no_candidates' };
        }

        // 通知送信が成功した後にのみクールダウンを消費・永続化する（送信失敗時に封殺しない）
        await params.sendNotification(candidates);

        const doneMs = now();
        const doneMin = Math.floor(doneMs / 60_000);
        const postSendState = await loadMergedState(
          params.cooldownHours,
          doneMin,
        );
        const nextCooldown: Record<string, number> = {
          ...postSendState.cooldownMap,
        };
        for (const c of candidates) {
          nextCooldown[c.id] = doneMin;
        }
        const nextState: ProximityNotifyState = {
          lastGlobalTsMs: Math.max(postSendState.lastGlobalTsMs, doneMs),
          cooldownMap: pruneExpiredCooldownMap(
            nextCooldown,
            params.cooldownHours,
            doneMin,
          ),
        };
        memoryState = nextState;
        await deps.writeState(nextState).catch(() => {});

        return { sent: true, count: candidates.length };
      } finally {
        inFlight = false;
      }
    },

    async getNotifiableSpots<T extends MaskedSpotSummary>(
      spots: readonly T[],
      options: {
        radiusMeters: number;
        cooldownHours: number;
        nowMs?: number;
      },
    ): Promise<T[]> {
      const tsMs = options.nowMs ?? now();
      const tsMin = Math.floor(tsMs / 60_000);
      const state = await loadMergedState(options.cooldownHours, tsMin);
      return filterNotifiableSpots(spots, {
        cooldownMap: state.cooldownMap,
        cooldownHours: options.cooldownHours,
        radiusMeters: options.radiusMeters,
        nowMin: tsMin,
      });
    },

    async markSpotsNotifiedExternally(
      spotIds: readonly string[],
      cooldownHours: number,
      options?: { nowMs?: number; updateGlobalTs?: boolean },
    ): Promise<void> {
      if (spotIds.length === 0) return;
      const tsMs = options?.nowMs ?? now();
      const tsMin = Math.floor(tsMs / 60_000);
      const state = await loadMergedState(cooldownHours, tsMin);
      const nextCooldown: Record<string, number> = { ...state.cooldownMap };
      for (const id of spotIds) {
        nextCooldown[id] = tsMin;
      }
      const nextState: ProximityNotifyState = {
        lastGlobalTsMs: options?.updateGlobalTs
          ? Math.max(state.lastGlobalTsMs, tsMs)
          : state.lastGlobalTsMs,
        cooldownMap: pruneExpiredCooldownMap(
          nextCooldown,
          cooldownHours,
          tsMin,
        ),
      };
      // 先に同期的に memoryState を更新して、進行中の tryNotify の post-fetch チェックに即時反映する
      memoryState = nextState;
      await deps.writeState(nextState).catch(() => {});
    },
  };
}
