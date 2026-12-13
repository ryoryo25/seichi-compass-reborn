import {
  type AuthUser,
  type ExplorerSettings,
  ExplorerSettingsSchema,
  haversineDistanceMeters,
  type MaskedSpotSummary,
  type MediaCategory,
  type VisitRecord,
} from '@seichi/shared';
import * as Linking from 'expo-linking';
import * as Location from 'expo-location';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import type React from 'react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  type ApiMetaResponse,
  getStoredSessionToken,
  mobileApi,
  saveSessionToken,
} from '../api/client.ts';
import {
  filterForegroundNotifiableSpots,
  recordForegroundNotifiedSpots,
  syncBackgroundProximityMonitoring,
} from '../services/geofencing.ts';

WebBrowser.maybeCompleteAuthSession();

// 初期位置デフォルト: 東京駅周辺（GPS未許可時フォールバック）
const DEFAULT_COORDS = { lat: 35.681236, lng: 139.767125 };
const FOREGROUND_NOTIFY_COOLDOWN_MS = 30 * 60 * 1000;
const PENDING_OAUTH_GUEST_KEY = 'seichi_pending_oauth_guest_v1';

function extractOAuthResultFromUrl(url: string): {
  sessionToken?: string;
  error?: string;
} {
  const hashIdx = url.indexOf('#');
  const queryIdx = url.indexOf('?');
  const fragmentStr = hashIdx >= 0 ? url.slice(hashIdx + 1) : '';
  const queryStr =
    queryIdx >= 0
      ? url.slice(queryIdx + 1, hashIdx >= 0 ? hashIdx : undefined)
      : '';
  const params = new URLSearchParams(fragmentStr || queryStr);
  return {
    sessionToken: params.get('sessionToken') ?? undefined,
    error: params.get('error') ?? undefined,
  };
}

function mapOAuthErrorToJapanese(code?: string): string {
  if (!code) return 'ログイン処理を完了できませんでした。もう一度お試しください。';
  if (code === 'access_denied') return 'ログインがキャンセルされました。';
  if (code === 'account_not_linked') {
    return '既存アカウントとの連携処理に失敗しました。しばらく経ってから再度お試しください。';
  }
  if (code === 'oauth_unconfigured') {
    return '現在この環境では外部ログインが設定されていません。';
  }
  return 'ログインに失敗しました。通信環境をご確認のうえ再度お試しください。';
}

export interface OAuthActionResult {
  ok: boolean;
  cancelled?: boolean;
  error?: string;
}

interface AppContextValue {
  meta: ApiMetaResponse | null;
  user: AuthUser | null;
  visits: Record<string, VisitRecord>;
  settings: ExplorerSettings;
  coords: { lat: number; lng: number };
  usingRealGps: boolean;
  spots: MaskedSpotSummary[];
  loadingSpots: boolean;
  selectedMember: string;
  setSelectedMember: (m: string) => void;
  selectedMedia: MediaCategory | '';
  setSelectedMedia: (c: MediaCategory | '') => void;
  selectedPrefecture: string;
  setSelectedPrefecture: (p: string) => void;
  onlyUnvisited: boolean;
  setOnlyUnvisited: (v: boolean) => void;
  tagQuery: string;
  setTagQuery: (q: string) => void;
  pendingSharedUrl: string | null;
  setPendingSharedUrl: (url: string | null) => void;
  geofenceStatusText: string;
  nearbySummary: { count: number; nearest: MaskedSpotSummary } | null;
  dismissNearbyBanner: () => void;
  refreshGpsLocation: () => Promise<void>;
  setSimulatedCoords: (lat: number, lng: number) => void;
  refreshSpots: () => Promise<void>;
  reloadSession: () => Promise<void>;
  updateSettings: (next: ExplorerSettings) => Promise<void>;
  requestPermissionsAndSyncNotification: (
    nextSettings: ExplorerSettings,
  ) => Promise<void>;
  signInWithOAuth: (
    provider: 'google' | 'twitter' | 'apple',
  ) => Promise<OAuthActionResult>;
  handleOAuthCallbackUrl: (
    url: string,
    options?: { fromDeepLink?: boolean },
  ) => Promise<{ ok: boolean; error?: string; suppressedAlert?: boolean }>;
  signOut: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [meta, setMeta] = useState<ApiMetaResponse | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [visits, setVisits] = useState<Record<string, VisitRecord>>({});
  const [settings, setSettings] = useState<ExplorerSettings>(() =>
    ExplorerSettingsSchema.parse({}),
  );
  const [coords, setCoords] = useState(DEFAULT_COORDS);
  const [usingRealGps, setUsingRealGps] = useState(false);
  const [spots, setSpots] = useState<MaskedSpotSummary[]>([]);
  const [spotsUnfiltered, setSpotsUnfiltered] = useState(false);
  const [loadingSpots, setLoadingSpots] = useState(true);
  const [selectedMember, setSelectedMember] = useState('');
  const [selectedMedia, setSelectedMedia] = useState<MediaCategory | ''>('');
  const [selectedPrefecture, setSelectedPrefecture] = useState('');
  const [onlyUnvisited, setOnlyUnvisited] = useState(false);
  const [tagQuery, setTagQuery] = useState('');
  const [debouncedTagQuery, setDebouncedTagQuery] = useState('');
  const [pendingSharedUrl, setPendingSharedUrl] = useState<string | null>(null);
  const [geofenceStatusText, setGeofenceStatusText] = useState('未起動');
  const [nearbySummary, setNearbySummary] = useState<{
    count: number;
    nearest: MaskedSpotSummary;
  } | null>(null);

  const initializedRef = useRef(false);
  const lastForegroundNotifyTsRef = useRef(0);
  const notifiedSpotTsRef = useRef<Record<string, number>>({});
  const lastGeofenceSyncRef = useRef<{
    lat: number;
    lng: number;
    settingsKey: string;
  } | null>(null);
  const oauthSessionInProgressRef = useRef(false);
  const recentlyHandledOAuthUrlsRef = useRef<
    Map<string, { result: { ok: boolean; error?: string }; ts: number }>
  >(new Map());
  const activeSessionDeepLinkRef = useRef<
    Promise<{ ok: boolean; error?: string }> | null
  >(null);
  const inFlightOAuthCallbackRef = useRef<{
    url: string;
    promise: Promise<{ ok: boolean; error?: string }>;
  } | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedTagQuery(tagQuery.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [tagQuery]);

  const reloadSession = useCallback(async () => {
    const session = await mobileApi.initOrRestoreSession();
    setUser(session.user);
    setVisits(session.visits);
    setSettings(session.user.settings);
  }, []);

  const refreshGpsLocation = useCallback(async () => {
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== 'granted') return;
      const loc = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });
      setCoords({
        lat: Number(loc.coords.latitude.toFixed(6)),
        lng: Number(loc.coords.longitude.toFixed(6)),
      });
      setUsingRealGps(true);
    } catch {
      // Keep current/fallback coords
    }
  }, []);

  const setSimulatedCoords = useCallback((lat: number, lng: number) => {
    setCoords({ lat, lng });
    setUsingRealGps(false);
  }, []);

  const refreshSpots = useCallback(async () => {
    const isUnfiltered =
      selectedMember === '' &&
      selectedMedia === '' &&
      selectedPrefecture === '' &&
      debouncedTagQuery === '';
    if (!isUnfiltered) {
      setSpotsUnfiltered(false);
    }
    setLoadingSpots(true);
    try {
      const res = await mobileApi.searchSpots({
        lat: coords.lat,
        lng: coords.lng,
        member: selectedMember || undefined,
        notificationMembers:
          settings.notificationMembers.length > 0
            ? settings.notificationMembers
            : undefined,
        mediaCategory: selectedMedia || undefined,
        prefecture: selectedPrefecture || undefined,
        tagQuery: debouncedTagQuery || undefined,
        limit: 250,
        maskLevel: settings.maskLevel,
        tagVisibility: settings.tagVisibility,
        mapMode: settings.mapMode,
      });
      setSpots(res.spots);
      setSpotsUnfiltered(isUnfiltered);
    } catch {
      // Offline / API unreachable
    } finally {
      setLoadingSpots(false);
    }
  }, [
    coords.lat,
    coords.lng,
    selectedMember,
    selectedMedia,
    selectedPrefecture,
    debouncedTagQuery,
    settings.maskLevel,
    settings.tagVisibility,
    settings.mapMode,
    settings.notificationMembers,
  ]);

  // 初回起動ブートストラップ
  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;
    void (async () => {
      await Promise.allSettled([
        mobileApi.fetchMeta().then(setMeta),
        reloadSession(),
        refreshGpsLocation(),
      ]);
    })();
  }, [reloadSession, refreshGpsLocation]);

  // 条件変更時にスポット再検索
  useEffect(() => {
    void refreshSpots();
  }, [refreshSpots]);

  // フォアグラウンド近接バナー（実GPS確定・フィルタ未絞り込みかつ最新spots取得完了時のみ実行し、バックグラウンド通知履歴とも双方向同期）
  useEffect(() => {
    if (
      !usingRealGps ||
      settings.notificationMode === 'off' ||
      loadingSpots ||
      !spotsUnfiltered ||
      spots.length === 0 ||
      selectedMember !== '' ||
      selectedMedia !== '' ||
      selectedPrefecture !== '' ||
      debouncedTagQuery !== ''
    ) {
      return;
    }
    const now = Date.now();
    if (now - lastForegroundNotifyTsRef.current < FOREGROUND_NOTIFY_COOLDOWN_MS) {
      return;
    }

    let cancelled = false;
    void (async () => {
      const persistedCandidates = await filterForegroundNotifiableSpots(
        spots,
        settings.notificationRadiusMeters,
        settings.notificationCooldownHours,
      );
      if (cancelled || persistedCandidates.length === 0) return;

      const checkNow = Date.now();
      if (
        checkNow - lastForegroundNotifyTsRef.current <
        FOREGROUND_NOTIFY_COOLDOWN_MS
      ) {
        return;
      }

      const cooldownMs = settings.notificationCooldownHours * 3600 * 1000;
      const candidates = persistedCandidates.filter((s) => {
        const lastNotified = notifiedSpotTsRef.current[s.id] ?? 0;
        return checkNow - lastNotified >= cooldownMs;
      });

      if (candidates.length > 0) {
        lastForegroundNotifyTsRef.current = checkNow;
        for (const c of candidates) {
          notifiedSpotTsRef.current[c.id] = checkNow;
        }
        await recordForegroundNotifiedSpots(
          candidates.map((c) => c.id),
          settings.notificationCooldownHours,
        );
        if (!cancelled) {
          setNearbySummary({ count: candidates.length, nearest: candidates[0]! });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    usingRealGps,
    loadingSpots,
    spotsUnfiltered,
    spots,
    selectedMember,
    selectedMedia,
    selectedPrefecture,
    debouncedTagQuery,
    settings.notificationMode,
    settings.notificationRadiusMeters,
    settings.notificationCooldownHours,
    settings.notificationMembers,
  ]);

  const dismissNearbyBanner = useCallback(() => {
    setNearbySummary(null);
  }, []);

  const applyGeofenceResultStatus = useCallback(
    (mode: ExplorerSettings['notificationMode'], res: { active: boolean; reason?: string }) => {
      if (mode === 'off') {
        setGeofenceStatusText('OFF');
      } else if (res.active) {
        setGeofenceStatusText(
          mode === 'power_save' ? '省電力エリア通知稼働中' : 'お出かけ中モード稼働中',
        );
      } else {
        setGeofenceStatusText(res.reason ?? '待機中');
      }
    },
    [],
  );

  // バックグラウンド近接通知同期（UIフィルタ配列には依存させず、実GPS取得後かつ500m以上移動または設定変更時のみ同期）
  useEffect(() => {
    if (settings.notificationMode !== 'off' && !usingRealGps) {
      return;
    }

    const settingsKey = JSON.stringify({
      mode: settings.notificationMode,
      radius: settings.notificationRadiusMeters,
      cooldown: settings.notificationCooldownHours,
      members: settings.notificationMembers,
      mask: settings.maskLevel,
      tags: settings.tagVisibility,
    });

    const prev = lastGeofenceSyncRef.current;
    if (
      prev &&
      prev.settingsKey === settingsKey &&
      (settings.notificationMode === 'off' ||
        haversineDistanceMeters(prev.lat, prev.lng, coords.lat, coords.lng) < 500)
    ) {
      return;
    }

    lastGeofenceSyncRef.current = {
      lat: coords.lat,
      lng: coords.lng,
      settingsKey,
    };

    void syncBackgroundProximityMonitoring({
      settings,
      userLat: coords.lat,
      userLng: coords.lng,
      promptPermissions: false,
    }).then((res) => applyGeofenceResultStatus(settings.notificationMode, res));
  }, [settings, coords.lat, coords.lng, usingRealGps, applyGeofenceResultStatus]);

  const requestPermissionsAndSyncNotification = useCallback(
    async (nextSettings: ExplorerSettings) => {
      const res = await syncBackgroundProximityMonitoring({
        settings: nextSettings,
        userLat: coords.lat,
        userLng: coords.lng,
        promptPermissions: true,
      });
      applyGeofenceResultStatus(nextSettings.notificationMode, res);
    },
    [coords.lat, coords.lng, applyGeofenceResultStatus],
  );

  const updateSettings = useCallback(
    async (next: ExplorerSettings) => {
      const prev = settings;
      setSettings(next);
      try {
        const res = await mobileApi.updateSettings(next);
        setUser(res.user);
      } catch (err) {
        setSettings(prev);
        throw err;
      }
    },
    [settings],
  );

  const handleOAuthCallbackUrl = useCallback(
    async (
      url: string,
      options?: { fromDeepLink?: boolean },
    ): Promise<{ ok: boolean; error?: string; suppressedAlert?: boolean }> => {
      const now = Date.now();
      for (const [k, entry] of recentlyHandledOAuthUrlsRef.current) {
        if (now - entry.ts > 10_000) {
          recentlyHandledOAuthUrlsRef.current.delete(k);
        }
      }

      const shouldSuppressAlert = Boolean(
        options?.fromDeepLink && oauthSessionInProgressRef.current,
      );

      const cached = recentlyHandledOAuthUrlsRef.current.get(url);
      if (cached) {
        return {
          ...cached.result,
          suppressedAlert: Boolean(options?.fromDeepLink),
        };
      }

      const existing = inFlightOAuthCallbackRef.current;
      if (existing && existing.url === url) {
        const res = await existing.promise;
        return {
          ...res,
          suppressedAlert: Boolean(options?.fromDeepLink),
        };
      }

      const task = (async (): Promise<{ ok: boolean; error?: string }> => {
        const { sessionToken, error } = extractOAuthResultFromUrl(url);
        if (error || !sessionToken) {
          await SecureStore.deleteItemAsync(PENDING_OAUTH_GUEST_KEY).catch(() => {});
          return { ok: false, error: mapOAuthErrorToJapanese(error) };
        }

        const pendingGuestToken = await SecureStore.getItemAsync(
          PENDING_OAUTH_GUEST_KEY,
        ).catch(() => null);
        await SecureStore.deleteItemAsync(PENDING_OAUTH_GUEST_KEY).catch(() => {});

        await saveSessionToken(sessionToken);

        if (pendingGuestToken && pendingGuestToken !== sessionToken) {
          await mobileApi.mergeGuestSession(pendingGuestToken).catch(() => {});
        }

        await reloadSession();
        await refreshSpots();
        return { ok: true };
      })();

      inFlightOAuthCallbackRef.current = { url, promise: task };
      if (shouldSuppressAlert) {
        activeSessionDeepLinkRef.current = task;
      }

      try {
        const res = await task;
        recentlyHandledOAuthUrlsRef.current.set(url, {
          result: res,
          ts: Date.now(),
        });
        return {
          ...res,
          suppressedAlert: shouldSuppressAlert,
        };
      } finally {
        if (inFlightOAuthCallbackRef.current?.url === url) {
          inFlightOAuthCallbackRef.current = null;
        }
      }
    },
    [reloadSession, refreshSpots],
  );

  const signInWithOAuth = useCallback(
    async (
      provider: 'google' | 'twitter' | 'apple',
    ): Promise<OAuthActionResult> => {
      const previousToken = await getStoredSessionToken();
      if (user?.isAnonymous && previousToken) {
        await SecureStore.setItemAsync(
          PENDING_OAUTH_GUEST_KEY,
          previousToken,
        ).catch(() => {});
      } else {
        await SecureStore.deleteItemAsync(PENDING_OAUTH_GUEST_KEY).catch(() => {});
      }

      const redirectUri = Linking.createURL('auth/callback');
      const authUrl = mobileApi.getMobileOAuthStartUrl(provider, redirectUri);

      activeSessionDeepLinkRef.current = null;
      oauthSessionInProgressRef.current = true;
      try {
        const result = await WebBrowser.openAuthSessionAsync(authUrl, redirectUri);
        if (result.type === 'success' && result.url) {
          const cbRes = await handleOAuthCallbackUrl(result.url);
          return cbRes.ok
            ? { ok: true }
            : { ok: false, error: cbRes.error };
        }
        const deepLinkTask = activeSessionDeepLinkRef.current as Promise<{
          ok: boolean;
          error?: string;
        }> | null;
        if (deepLinkTask) {
          const cbRes = await deepLinkTask;
          return cbRes.ok
            ? { ok: true }
            : { ok: false, error: cbRes.error };
        }
        await SecureStore.deleteItemAsync(PENDING_OAUTH_GUEST_KEY).catch(() => {});
        if (result.type === 'cancel' || result.type === 'dismiss') {
          return { ok: false, cancelled: true };
        }
        return {
          ok: false,
          error: 'ログイン処理を完了できませんでした。もう一度お試しください。',
        };
      } catch {
        // 外部ブラウザフォールバック時、PENDING_OAUTH_GUEST_KEY は SecureStore に永続化されたままコールバックを待つ
        oauthSessionInProgressRef.current = false;
        activeSessionDeepLinkRef.current = null;
        await Linking.openURL(authUrl);
        return { ok: false, cancelled: true };
      } finally {
        oauthSessionInProgressRef.current = false;
        activeSessionDeepLinkRef.current = null;
      }
    },
    [user?.isAnonymous, handleOAuthCallbackUrl],
  );

  const signOut = useCallback(async () => {
    await mobileApi.signOut();
    await reloadSession();
    await refreshSpots();
  }, [reloadSession, refreshSpots]);

  return (
    <AppContext.Provider
      value={{
        meta,
        user,
        visits,
        settings,
        coords,
        usingRealGps,
        spots,
        loadingSpots,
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
        pendingSharedUrl,
        setPendingSharedUrl,
        geofenceStatusText,
        nearbySummary,
        dismissNearbyBanner,
        refreshGpsLocation,
        setSimulatedCoords,
        refreshSpots,
        reloadSession,
        updateSettings,
        requestPermissionsAndSyncNotification,
        signInWithOAuth,
        handleOAuthCallbackUrl,
        signOut,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useApp must be used inside AppProvider');
  }
  return ctx;
}
