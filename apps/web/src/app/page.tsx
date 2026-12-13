'use client';

import {
  type AuthUser,
  type ExplorerSettings,
  ExplorerSettingsSchema,
  filterNotifiableSpots,
  formatDistance,
  getVisitStatusBadge,
  GLOBAL_NOTIFY_MIN_INTERVAL_MS,
  haversineDistanceMeters,
  HINATAZAKA_MEMBERS,
  MEDIA_CATEGORY_META,
  type MaskedSpotSummary,
  type MediaCategory,
  pruneExpiredCooldownMap,
  type Spot,
  type SpotComment,
  type VisitRecord,
} from '@seichi/shared';
import {
  Award,
  BellRing,
  Compass,
  FlaskConical,
  LocateFixed,
  Map as MapIcon,
  PlusCircle,
  Radar,
  Search,
  Settings,
  ShieldCheck,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AuthModal } from '@/components/auth/AuthModal';
import { CompassView } from '@/components/compass/CompassView';
import { SeichiMap } from '@/components/map/SeichiMap';
import { ProfilePanel } from '@/components/profile/ProfilePanel';
import { SettingsPanel } from '@/components/profile/SettingsPanel';
import { RegisterSpotPanel } from '@/components/register/RegisterSpotPanel';
import { ArrivalCelebration } from '@/components/spot/ArrivalCelebration';
import { SpotDetailModal } from '@/components/spot/SpotDetailModal';

type TabKey = 'explore' | 'map' | 'register' | 'profile';

const DEMO_LOCATION_PRESETS: ReadonlyArray<{
  label: string;
  lat: number;
  lng: number;
}> = [
  { label: '渋谷・原宿（キャットストリート周辺）', lat: 35.6626, lng: 139.7038 },
  { label: '港区三田（日向坂周辺）', lat: 35.6518, lng: 139.7372 },
  { label: '水道橋（東京ドーム周辺）', lat: 35.7042, lng: 139.7528 },
  { label: '横浜（横浜スタジアム・みなとみらい）', lat: 35.4438, lng: 139.6402 },
  { label: '宮崎（サンマリンスタジアム周辺）', lat: 31.8258, lng: 131.4465 },
];

export default function HomePage() {
  const [activeTab, setActiveTab] = useState<TabKey>('explore');
  const [showSettingsView, setShowSettingsView] = useState(false);
  const [sessionReady, setSessionReady] = useState(false);

  // サーバー同期された認証ユーザー & 訪問記録
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [settings, setSettings] = useState<ExplorerSettings>(() =>
    ExplorerSettingsSchema.parse({}),
  );
  const [visitBook, setVisitBook] = useState<Record<string, VisitRecord>>({});
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [authErrorBanner, setAuthErrorBanner] = useState<string | null>(null);

  // 位置情報 & シミュレーター
  const [isDemoMode, setIsDemoMode] = useState(false);
  const [hasGpsFix, setHasGpsFix] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [metaLoaded, setMetaLoaded] = useState(false);
  const [showSimulatorBar, setShowSimulatorBar] = useState(false);
  const [userLat, setUserLat] = useState(DEMO_LOCATION_PRESETS[0]!.lat);
  const [userLng, setUserLng] = useState(DEMO_LOCATION_PRESETS[0]!.lng);
  const [deviceHeadingDeg, setDeviceHeadingDeg] = useState(0);
  const [devicePitchDeg, setDevicePitchDeg] = useState(0);

  // SeichiCompass-Android (CompassFragment.kt) の historySize = 10 移動平均フィルタ
  const headingHistoryRef = useRef<{
    sin: number[];
    cos: number[];
    pitch: number[];
    pos: number;
    count: number;
  }>({
    sin: new Array(10).fill(0),
    cos: new Array(10).fill(1),
    pitch: new Array(10).fill(0),
    pos: 0,
    count: 0,
  });

  // メタ情報 & 機能フラグ
  const [meta, setMeta] = useState<{
    totalSpots: number;
    totalEpisodes: number;
    prefectures: Array<{ prefecture: string; totalSpots: number }>;
    oauthProviders: { twitter: boolean; google: boolean; apple: boolean };
    allowDevRoleSwitch: boolean;
    enableDemoSimulator: boolean;
  }>({
    totalSpots: 0,
    totalEpisodes: 0,
    prefectures: [],
    oauthProviders: { twitter: false, google: false, apple: false },
    allowDevRoleSwitch: false,
    enableDemoSimulator: false,
  });

  // 検索フィルタ
  const [filterMember, setFilterMember] = useState('');
  const [filterCategory, setFilterCategory] = useState<MediaCategory | ''>('');
  const [filterPrefecture, setFilterPrefecture] = useState('');
  const [tagQuery, setTagQuery] = useState('');
  const [debouncedTagQuery, setDebouncedTagQuery] = useState('');
  const [onlyUnvisited, setOnlyUnvisited] = useState(false);

  // 周辺スポット & 選択中コンパス（遠方スポット直接指定時のフォールバック含む）
  const [spots, setSpots] = useState<MaskedSpotSummary[]>([]);
  const [spotsUnfiltered, setSpotsUnfiltered] = useState(false);
  const [loadingSpots, setLoadingSpots] = useState(true);
  const [selectedCompassSpotId, setSelectedCompassSpotId] = useState<string | null>(
    null,
  );
  const [fallbackCompassSpot, setFallbackCompassSpot] =
    useState<MaskedSpotSummary | null>(null);
  const [needsCompassPermission, setNeedsCompassPermission] = useState(false);
  const lastGpsPosRef = useRef<{ lat: number; lng: number } | null>(null);
  const hasAbsoluteOrientationRef = useRef(false);
  const lastHeadingEmitRef = useRef<{ deg: number; ts: number }>({
    deg: 0,
    ts: 0,
  });
  const initialCompassTargetRef = useRef<string | null>(null);
  const handledInitialVisitedCompassRef = useRef(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedTagQuery(tagQuery.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [tagQuery]);

  // 解禁モーダル & 到着お祝いクラッカー演出
  const [unlockedModalData, setUnlockedModalData] = useState<{
    spot: Spot;
    comments: SpotComment[];
    nearbyUnvisitedSpots: MaskedSpotSummary[];
  } | null>(null);
  const [celebrationData, setCelebrationData] = useState<{
    spotTitle: string;
    prefecture: string;
    selfDiscovered: boolean;
  } | null>(null);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [isUnlocking, setIsUnlocking] = useState(false);

  // 接近通知クールダウン（都内連続通知を防ぐため30分のグローバル間引き＋件数集約＋localStorage永続化）
  const notifiedSpotTimestamps = useRef<Record<string, number>>({});
  const lastGlobalNotifyTsRef = useRef(0);
  const [proximityToastInfo, setProximityToastInfo] = useState<{
    count: number;
    nearest: MaskedSpotSummary;
  } | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const raw = window.localStorage.getItem('seichi_web_notify_state_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as {
          lastGlobalTs?: number;
          spotTs?: Record<string, number>;
        };
        if (typeof parsed.lastGlobalTs === 'number') {
          lastGlobalNotifyTsRef.current = parsed.lastGlobalTs;
        }
        if (parsed.spotTs && typeof parsed.spotTs === 'object') {
          const normalized: Record<string, number> = {};
          for (const [k, v] of Object.entries(parsed.spotTs)) {
            if (typeof v === 'number' && Number.isFinite(v)) {
              // 旧ミリ秒形式を分単位へ正規化
              normalized[k] = v > 1_000_000_000_000 ? Math.floor(v / 60_000) : v;
            }
          }
          notifiedSpotTimestamps.current = normalized;
        }
      }
    } catch {
      // ignore localStorage errors
    }

    const params = new URLSearchParams(window.location.search);
    const compassTarget = params.get('compass');
    if (compassTarget) {
      initialCompassTargetRef.current = compassTarget;
      setSelectedCompassSpotId(compassTarget);
      setActiveTab('explore');
    }
    const authError = params.get('auth_error');
    if (authError) {
      const msg =
        authError === 'access_denied'
          ? 'ログインがキャンセルされました。'
          : authError === 'account_not_linked'
            ? '既存アカウントとの連携処理に失敗しました。しばらく経ってから再度お試しください。'
            : 'ログイン処理に失敗しました。もう一度お試しください。';
      setAuthErrorBanner(msg);
      params.delete('auth_error');
      const nextQs = params.toString();
      window.history.replaceState(
        null,
        '',
        `${window.location.pathname}${nextQs ? `?${nextQs}` : ''}`,
      );
    }
  }, []);

  // 1. セッション初期化（ゲスト匿名セッション自動発行または既存セッション復元）
  const initSession = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/session', { method: 'POST' });
      if (res.ok) {
        const data = (await res.json()) as {
          user: AuthUser;
          visits: Record<string, VisitRecord>;
        };
        setCurrentUser(data.user);
        setSettings(data.user.settings);
        setVisitBook(data.visits);
      }
    } finally {
      setSessionReady(true);
    }
  }, []);

  useEffect(() => {
    initSession();
  }, [initSession]);

  // 2. メタデータ取得
  const fetchMeta = useCallback(async () => {
    try {
      const res = await fetch('/api/meta');
      if (!res.ok) return;
      const data = await res.json();
      setMeta(data);
      if (!data.enableDemoSimulator) {
        setIsDemoMode(false);
        setShowSimulatorBar(false);
      }
    } catch {
      // ignore
    } finally {
      setMetaLoaded(true);
    }
  }, []);

  useEffect(() => {
    fetchMeta();
  }, [fetchMeta]);

  const applyOrientationEvent = useCallback(
    (event: DeviceOrientationEvent, isAbsoluteSource: boolean) => {
      const webkitHeading = (
        event as DeviceOrientationEvent & { webkitCompassHeading?: number }
      ).webkitCompassHeading;
      if (!isAbsoluteSource && typeof webkitHeading !== 'number' && !event.absolute) {
        return;
      }
      const rawHeading =
        typeof webkitHeading === 'number'
          ? webkitHeading
          : typeof event.alpha === 'number'
            ? (360 - event.alpha) % 360
            : null;
      if (rawHeading === null) return;

      const hist = headingHistoryRef.current;
      const rad = (rawHeading * Math.PI) / 180;
      hist.sin[hist.pos] = Math.sin(rad);
      hist.cos[hist.pos] = Math.cos(rad);
      hist.pitch[hist.pos] = typeof event.beta === 'number' ? event.beta : 0;
      hist.pos = (hist.pos + 1) % 10;
      hist.count = Math.min(10, hist.count + 1);

      let sumSin = 0;
      let sumCos = 0;
      let sumPitch = 0;
      for (let i = 0; i < hist.count; i++) {
        sumSin += hist.sin[i]!;
        sumCos += hist.cos[i]!;
        sumPitch += hist.pitch[i]!;
      }
      const avgHeading =
        ((Math.atan2(sumSin / hist.count, sumCos / hist.count) * 180) /
          Math.PI +
          360) %
        360;
      const avgPitch = sumPitch / hist.count;

      const nowTs = Date.now();
      const angleDelta = Math.abs(
        ((avgHeading - lastHeadingEmitRef.current.deg + 540) % 360) - 180,
      );
      if (angleDelta >= 1 || nowTs - lastHeadingEmitRef.current.ts >= 60) {
        lastHeadingEmitRef.current = { deg: avgHeading, ts: nowTs };
        setDeviceHeadingDeg(avgHeading);
        setDevicePitchDeg(avgPitch);
      }
    },
    [],
  );

  const handleRequestCompassPermission = useCallback(async () => {
    if (typeof DeviceOrientationEvent === 'undefined') return;
    const reqPerm = (
      DeviceOrientationEvent as unknown as {
        requestPermission?: () => Promise<'granted' | 'denied'>;
      }
    ).requestPermission;
    if (typeof reqPerm !== 'function') {
      setNeedsCompassPermission(false);
      return;
    }
    try {
      const state = await reqPerm();
      if (state === 'granted') {
        setNeedsCompassPermission(false);
      }
    } catch {
      // ignore user dismissal
    }
  }, []);

  // 3. リアルGPS（15m移動閾値デバウンス） & 磁気コンパス購読（iOS 13+ 権限プロンプト対応）
  useEffect(() => {
    if (isDemoMode || typeof window === 'undefined') return;

    if (typeof DeviceOrientationEvent !== 'undefined') {
      const reqPerm = (
        DeviceOrientationEvent as unknown as {
          requestPermission?: () => Promise<string>;
        }
      ).requestPermission;
      if (typeof reqPerm === 'function') {
        setNeedsCompassPermission(true);
      }
    }

    let watchId: number | null = null;
    if ('geolocation' in navigator) {
      watchId = navigator.geolocation.watchPosition(
        (pos) => {
          setHasGpsFix(true);
          setGpsError(null);
          const nextLat = Number(pos.coords.latitude.toFixed(6));
          const nextLng = Number(pos.coords.longitude.toFixed(6));
          const prev = lastGpsPosRef.current;
          if (
            !prev ||
            haversineDistanceMeters(prev.lat, prev.lng, nextLat, nextLng) >= 15
          ) {
            lastGpsPosRef.current = { lat: nextLat, lng: nextLng };
            setUserLat(nextLat);
            setUserLng(nextLng);
          }
        },
        (err) => {
          setGpsError(
            err.code === 1
              ? '位置情報へのアクセスが拒否されています。ブラウザの設定から位置情報を許可してください（現在は仮の基準位置を表示中）。'
              : '現在地GPSを取得できませんでした。屋外や電波の良い場所で再取得してください。',
          );
        },
        { enableHighAccuracy: true, maximumAge: 5000 },
      );
    } else {
      setGpsError('このブラウザでは位置情報（GPS）が利用できません。');
    }

    const onAbsoluteOrientation = (event: Event) => {
      hasAbsoluteOrientationRef.current = true;
      applyOrientationEvent(event as DeviceOrientationEvent, true);
    };
    const onRelativeOrientation = (event: DeviceOrientationEvent) => {
      const webkitHeading = (
        event as DeviceOrientationEvent & { webkitCompassHeading?: number }
      ).webkitCompassHeading;
      if (
        hasAbsoluteOrientationRef.current &&
        !event.absolute &&
        typeof webkitHeading !== 'number'
      ) {
        return;
      }
      applyOrientationEvent(
        event,
        Boolean(event.absolute || typeof webkitHeading === 'number'),
      );
    };

    window.addEventListener('deviceorientationabsolute', onAbsoluteOrientation, true);
    window.addEventListener('deviceorientation', onRelativeOrientation, true);
    return () => {
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      window.removeEventListener(
        'deviceorientationabsolute',
        onAbsoluteOrientation,
        true,
      );
      window.removeEventListener(
        'deviceorientation',
        onRelativeOrientation,
        true,
      );
    };
  }, [isDemoMode, applyOrientationEvent]);

  // 4. 周辺スポット検索（サーバー上の訪問状態と自動統合）
  const fetchSpots = useCallback(async () => {
    if (!sessionReady) return;
    const isUnfiltered =
      !filterMember && !filterCategory && !filterPrefecture && !debouncedTagQuery;
    if (!isUnfiltered) {
      setSpotsUnfiltered(false);
    }
    setLoadingSpots(true);
    try {
      const res = await fetch('/api/spots/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lat: userLat,
          lng: userLng,
          member: filterMember || undefined,
          notificationMembers:
            settings.notificationMembers.length > 0
              ? settings.notificationMembers
              : undefined,
          mediaCategory: filterCategory || undefined,
          prefecture: filterPrefecture || undefined,
          tagQuery: debouncedTagQuery || undefined,
          limit: 300,
          maskLevel: settings.maskLevel,
          tagVisibility: settings.tagVisibility,
          mapMode: settings.mapMode,
        }),
      });
      if (!res.ok) return;
      const data = (await res.json()) as { spots: MaskedSpotSummary[] };
      setSpots(data.spots);
      setSpotsUnfiltered(isUnfiltered);
    } finally {
      setLoadingSpots(false);
    }
  }, [
    sessionReady,
    userLat,
    userLng,
    filterMember,
    filterCategory,
    filterPrefecture,
    debouncedTagQuery,
    settings.maskLevel,
    settings.tagVisibility,
    settings.mapMode,
    settings.notificationMembers,
    visitBook,
  ]);

  useEffect(() => {
    fetchSpots();
  }, [fetchSpots]);

  // 4b. ?compass=<spotId> 等で最寄り300件外の遠方スポットが選択された場合の単体サマリ取得
  useEffect(() => {
    if (!sessionReady || !selectedCompassSpotId) {
      setFallbackCompassSpot(null);
      return;
    }
    if (spots.some((s) => s.id === selectedCompassSpotId)) {
      return;
    }
    let cancelled = false;
    const qs = new URLSearchParams({
      lat: String(userLat),
      lng: String(userLng),
      maskLevel: settings.maskLevel,
      tagVisibility: settings.tagVisibility,
      mapMode: settings.mapMode,
    });
    fetch(
      `/api/spots/${encodeURIComponent(selectedCompassSpotId)}/summary?${qs.toString()}`,
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { spot?: MaskedSpotSummary } | null) => {
        if (!cancelled && data?.spot) {
          setFallbackCompassSpot(data.spot);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [
    sessionReady,
    selectedCompassSpotId,
    spots,
    userLat,
    userLng,
    settings.maskLevel,
    settings.tagVisibility,
    settings.mapMode,
    visitBook,
  ]);

  // 5. 接近通知検知（実GPS取得またはデモ選択後・未絞り込み時・グローバル30分間引き＋件数集約＋localStorage永続化）
  useEffect(() => {
    if (
      !sessionReady ||
      !metaLoaded ||
      (!isDemoMode && !hasGpsFix) ||
      settings.notificationMode === 'off' ||
      loadingSpots ||
      !spotsUnfiltered ||
      spots.length === 0 ||
      filterMember !== '' ||
      filterCategory !== '' ||
      filterPrefecture !== '' ||
      debouncedTagQuery !== ''
    ) {
      return;
    }
    const now = Date.now();
    if (now - lastGlobalNotifyTsRef.current < GLOBAL_NOTIFY_MIN_INTERVAL_MS) {
      return;
    }
    const nowMin = Math.floor(now / 60_000);
    const activeCooldownMap = pruneExpiredCooldownMap(
      notifiedSpotTimestamps.current,
      settings.notificationCooldownHours,
      nowMin,
    );
    const candidates = filterNotifiableSpots(spots, {
      cooldownMap: activeCooldownMap,
      cooldownHours: settings.notificationCooldownHours,
      radiusMeters: settings.notificationRadiusMeters,
      nowMin,
    });

    if (candidates.length > 0) {
      lastGlobalNotifyTsRef.current = now;
      for (const c of candidates) {
        activeCooldownMap[c.id] = nowMin;
      }
      notifiedSpotTimestamps.current = pruneExpiredCooldownMap(
        activeCooldownMap,
        settings.notificationCooldownHours,
        nowMin,
      );
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(
            'seichi_web_notify_state_v1',
            JSON.stringify({
              lastGlobalTs: now,
              spotTs: notifiedSpotTimestamps.current,
            }),
          );
        } catch {
          // ignore
        }
      }
      setProximityToastInfo({
        count: candidates.length,
        nearest: candidates[0]!,
      });
    }
  }, [
    sessionReady,
    metaLoaded,
    isDemoMode,
    hasGpsFix,
    loadingSpots,
    spotsUnfiltered,
    spots,
    filterMember,
    filterCategory,
    filterPrefecture,
    debouncedTagQuery,
    settings.notificationMode,
    settings.notificationRadiusMeters,
    settings.notificationCooldownHours,
    settings.notificationMembers,
  ]);

  const displayedSpots = useMemo(() => {
    return onlyUnvisited
      ? spots.filter((s) => s.visitStatus === 'unvisited')
      : spots;
  }, [spots, onlyUnvisited]);

  const activeCompassSpot = useMemo(() => {
    if (!selectedCompassSpotId) return null;
    return (
      spots.find((s) => s.id === selectedCompassSpotId) ??
      (fallbackCompassSpot?.id === selectedCompassSpotId
        ? fallbackCompassSpot
        : null)
    );
  }, [spots, selectedCompassSpotId, fallbackCompassSpot]);

  const handleUpdateSettings = async (next: ExplorerSettings) => {
    const prevSettings = settings;
    setSettings(next);
    try {
      const res = await fetch('/api/me/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(next),
      });
      if (!res.ok) {
        setSettings(prevSettings);
        alert('設定の保存に失敗しました');
        return;
      }
      const data = (await res.json()) as { user: AuthUser };
      setCurrentUser(data.user);
    } catch {
      setSettings(prevSettings);
      alert('通信エラーにより設定を保存できませんでした');
    }
  };

  const handleToggleAdminForDev = async () => {
    if (!currentUser) return;
    const nextRole = currentUser.role === 'admin' ? 'user' : 'admin';
    const res = await fetch('/api/me/dev-role', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: nextRole }),
    });
    if (res.ok) {
      const data = (await res.json()) as { user: AuthUser };
      setCurrentUser(data.user);
    }
  };

  const handleSignOut = async () => {
    await fetch('/api/auth/signout', { method: 'POST' });
    await initSession();
  };

  const handleUnlockSpot = useCallback(
    async (
      spotId: string,
      mode: 'arrive' | 'give_up' | 'view_unlocked',
    ) => {
      setIsUnlocking(true);
      setUnlockError(null);
      try {
        const res = await fetch(`/api/spots/${spotId}/unlock`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userLat,
            userLng,
            mode,
            mapMode: settings.mapMode,
          }),
        });
        const data = (await res.json()) as {
          error?: string;
          spot?: Spot;
          visit?: VisitRecord;
          comments?: SpotComment[];
          nearbyUnvisitedSpots?: MaskedSpotSummary[];
        };
        if (!res.ok || !data.spot) {
          setUnlockError(data.error ?? '解禁できませんでした');
          return;
        }

        if (data.visit) {
          setVisitBook((prev) => ({ ...prev, [spotId]: data.visit! }));
        }

        setUnlockedModalData({
          spot: data.spot,
          comments: data.comments ?? [],
          nearbyUnvisitedSpots: data.nearbyUnvisitedSpots ?? [],
        });

        if (mode === 'arrive') {
          setCelebrationData({
            spotTitle: data.spot.title,
            prefecture: data.spot.prefecture,
            selfDiscovered: Boolean(data.visit?.selfDiscovered),
          });
        }
      } finally {
        setIsUnlocking(false);
      }
    },
    [userLat, userLng, settings.mapMode],
  );

  // ?compass=<spotId> で訪問済みスポットを開いた場合は詳細モーダルを自動表示
  useEffect(() => {
    if (!sessionReady || handledInitialVisitedCompassRef.current) return;
    const target = initialCompassTargetRef.current;
    if (!target) return;
    if (visitBook[target]?.status === 'visited') {
      handledInitialVisitedCompassRef.current = true;
      setSelectedCompassSpotId(null);
      void handleUnlockSpot(target, 'view_unlocked');
    }
  }, [sessionReady, visitBook, handleUnlockSpot]);

  const handleCelebrationFinish = useCallback(() => {
    setCelebrationData(null);
  }, []);

  const handleDemoApproach = async (spotId: string) => {
    const res = await fetch(`/api/demo/approach/${spotId}`, { method: 'POST' });
    if (!res.ok) return;
    const pos = (await res.json()) as { lat: number; lng: number };
    setIsDemoMode(true);
    setUserLat(pos.lat);
    setUserLng(pos.lng);
    setUnlockError(null);
  };

  const requestWebGpsFix = useCallback(() => {
    if (typeof window === 'undefined' || !('geolocation' in navigator)) {
      setGpsError('このブラウザでは位置情報（GPS）が利用できません。');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setHasGpsFix(true);
        setGpsError(null);
        const nextLat = Number(pos.coords.latitude.toFixed(6));
        const nextLng = Number(pos.coords.longitude.toFixed(6));
        lastGpsPosRef.current = { lat: nextLat, lng: nextLng };
        setUserLat(nextLat);
        setUserLng(nextLng);
      },
      (err) => {
        setGpsError(
          err.code === 1
            ? '位置情報へのアクセスが拒否されています。ブラウザの設定から位置情報を許可してください（現在は仮の基準位置を表示中）。'
            : '現在地GPSを取得できませんでした。屋外や電波の良い場所で再取得してください。',
        );
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 0 },
    );
  }, []);

  const nudgeLocation = (dLat: number, dLng: number) => {
    setIsDemoMode(true);
    setUserLat((prev) => Number((prev + dLat).toFixed(6)));
    setUserLng((prev) => Number((prev + dLng).toFixed(6)));
  };

  const visitedCount = useMemo(
    () => Object.values(visitBook).filter((v) => v.status === 'visited').length,
    [visitBook],
  );

  return (
    <div className="min-h-screen flex flex-col">
      {/* ヘッダー */}
      <header className="sticky top-0 z-30 bg-white/90 backdrop-blur-md border-b border-sky-100">
        <div className="max-w-6xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-2xl bg-gradient-to-br from-sky-400 to-sky-600 text-white flex items-center justify-center shadow-sm">
              <Compass className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base sm:text-lg font-black text-slate-900 tracking-tight">
                  聖地コンパス
                </h1>
                <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-sky-100 text-sky-700">
                  日向坂46 Edition
                </span>
              </div>
              <p className="text-[11px] text-slate-500 hidden sm:block">
                収録聖地 {meta.totalSpots.toLocaleString()}ヶ所（計{' '}
                {meta.totalEpisodes.toLocaleString()}エピソード）・達成 {visitedCount}ヶ所
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {meta.enableDemoSimulator && (
              <button
                type="button"
                onClick={() => setShowSimulatorBar((v) => !v)}
                className={`px-2.5 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1 border cursor-pointer ${
                  showSimulatorBar
                    ? 'bg-sky-50 text-sky-700 border-sky-200'
                    : 'bg-white text-slate-600 border-slate-200'
                }`}
              >
                <FlaskConical className="w-3.5 h-3.5" />
                位置シミュレーター
              </button>
            )}

            {meta.allowDevRoleSwitch && currentUser && (
              <button
                type="button"
                onClick={handleToggleAdminForDev}
                title="開発環境用：管理者モード切替"
                className={`px-2.5 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1 border cursor-pointer ${
                  currentUser.role === 'admin'
                    ? 'bg-indigo-600 text-white border-indigo-700'
                    : 'bg-white text-slate-500 border-slate-200 hover:text-slate-800'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                {currentUser.role === 'admin' ? 'Admin有効' : 'Admin切替'}
              </button>
            )}

            {currentUser?.isAnonymous ? (
              <button
                type="button"
                onClick={() => setShowAuthModal(true)}
                className="px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-2xs cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" />
                ログイン
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setActiveTab('profile');
                  setShowSettingsView(false);
                }}
                className="px-3 py-1.5 rounded-xl bg-sky-50 border border-sky-200 text-sky-800 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <UserCheck className="w-3.5 h-3.5" />
                {currentUser?.name}
              </button>
            )}

            <button
              type="button"
              aria-label="設定を開く"
              onClick={() => setShowSettingsView((v) => !v)}
              className={`p-2 rounded-xl border cursor-pointer ${
                showSettingsView
                  ? 'bg-sky-600 text-white border-sky-600'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 位置シミュレーターバー */}
        {showSimulatorBar && meta.enableDemoSimulator && (
          <div className="bg-sky-950 text-sky-50 px-4 py-2.5 text-xs border-t border-sky-900">
            <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-extrabold text-sky-300">🧪 位置モード:</span>
                <button
                  type="button"
                  onClick={() => setIsDemoMode(false)}
                  className={`px-2.5 py-1 rounded-lg font-bold inline-flex items-center gap-1 cursor-pointer ${
                    !isDemoMode
                      ? 'bg-sky-500 text-white'
                      : 'bg-sky-900/70 text-sky-200 hover:bg-sky-800'
                  }`}
                >
                  <LocateFixed className="w-3.5 h-3.5" />
                  リアルGPS・磁気センサー
                </button>

                <select
                  value=""
                  onChange={(e) => {
                    const idx = Number(e.target.value);
                    const preset = DEMO_LOCATION_PRESETS[idx];
                    if (preset) {
                      setIsDemoMode(true);
                      setUserLat(preset.lat);
                      setUserLng(preset.lng);
                    }
                  }}
                  className="rounded-lg bg-sky-900 text-white border border-sky-700 px-2.5 py-1 font-semibold"
                >
                  <option value="" disabled>
                    📍 デモ現在地プリセット選択...
                  </option>
                  {DEMO_LOCATION_PRESETS.map((p, i) => (
                    <option key={p.label} value={i}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center gap-1 bg-sky-900/70 px-2 py-1 rounded-lg">
                  <span className="text-sky-300">徒歩移動:</span>
                  <button
                    type="button"
                    onClick={() => nudgeLocation(0.00045, 0)}
                    className="px-1.5 py-0.5 rounded bg-sky-800 hover:bg-sky-700 cursor-pointer"
                  >
                    北50m
                  </button>
                  <button
                    type="button"
                    onClick={() => nudgeLocation(-0.00045, 0)}
                    className="px-1.5 py-0.5 rounded bg-sky-800 hover:bg-sky-700 cursor-pointer"
                  >
                    南50m
                  </button>
                  <button
                    type="button"
                    onClick={() => nudgeLocation(0, 0.00055)}
                    className="px-1.5 py-0.5 rounded bg-sky-800 hover:bg-sky-700 cursor-pointer"
                  >
                    東50m
                  </button>
                  <button
                    type="button"
                    onClick={() => nudgeLocation(0, -0.00055)}
                    className="px-1.5 py-0.5 rounded bg-sky-800 hover:bg-sky-700 cursor-pointer"
                  >
                    西50m
                  </button>
                </div>

                {isDemoMode && (
                  <label className="inline-flex items-center gap-1.5 bg-sky-900/70 px-2.5 py-1 rounded-lg">
                    <span className="text-sky-300">端末の向き:</span>
                    <input
                      type="range"
                      min={0}
                      max={359}
                      value={deviceHeadingDeg}
                      onChange={(e) => setDeviceHeadingDeg(Number(e.target.value))}
                      className="w-20 accent-sky-400"
                    />
                    <span className="w-8 tabular-nums font-bold">
                      {Math.round(deviceHeadingDeg)}°
                    </span>
                  </label>
                )}
              </div>
            </div>
          </div>
        )}
      </header>

      {/* OAuth エラーバナー */}
      {authErrorBanner && (
        <div className="max-w-xl mx-auto w-full px-4 pt-3">
          <div className="rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 px-4 py-3 text-xs font-bold flex items-center justify-between gap-2">
            <span>⚠️ {authErrorBanner}</span>
            <button
              type="button"
              onClick={() => setAuthErrorBanner(null)}
              className="text-rose-500 hover:text-rose-800 px-2 py-0.5 cursor-pointer"
            >
              閉じる
            </button>
          </div>
        </div>
      )}

      {/* GPS未取得/拒否警告バナー */}
      {gpsError && !(isDemoMode && meta.enableDemoSimulator) && (
        <div className="max-w-xl mx-auto w-full px-4 pt-3">
          <div className="rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 px-4 py-3 text-xs font-bold flex items-center justify-between gap-2">
            <span>📡 {gpsError}</span>
            <button
              type="button"
              onClick={requestWebGpsFix}
              className="shrink-0 px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-extrabold cursor-pointer"
            >
              現在地を再取得
            </button>
          </div>
        </div>
      )}

      {/* 接近通知トースト */}
      {proximityToastInfo && (
        <div className="max-w-xl mx-auto w-full px-4 pt-3">
          <div className="rounded-2xl bg-gradient-to-r from-sky-600 to-indigo-600 text-white p-3.5 shadow-lg flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => {
                if (proximityToastInfo.count === 1) {
                  setSelectedCompassSpotId(proximityToastInfo.nearest.id);
                } else {
                  setSelectedCompassSpotId(null);
                }
                setActiveTab('explore');
                setProximityToastInfo(null);
              }}
              className="flex items-center gap-3 text-left flex-1 cursor-pointer"
            >
              <div className="w-9 h-9 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
                <BellRing className="w-5 h-5" />
              </div>
              <div>
                <p className="text-[11px] font-bold text-sky-100">
                  {proximityToastInfo.count === 1
                    ? '近くに未訪問の聖地が1件あります！（タップでコンパス起動）'
                    : `近くに未訪問の聖地が ${proximityToastInfo.count} 件あります！（タップで探索リストへ）`}
                </p>
                <p className="text-sm font-black">
                  {proximityToastInfo.count === 1
                    ? `${proximityToastInfo.nearest.displayTitle}（残り ${formatDistance(proximityToastInfo.nearest.distanceMeters)}）`
                    : `最寄り: ${proximityToastInfo.nearest.displayTitle}（残り ${formatDistance(proximityToastInfo.nearest.distanceMeters)}）ほか`}
                </p>
              </div>
            </button>
            <button
              type="button"
              onClick={() => setProximityToastInfo(null)}
              className="text-xs text-sky-100 hover:text-white px-2 py-1 cursor-pointer"
            >
              閉じる
            </button>
          </div>
        </div>
      )}

      {/* デスクトップナビ */}
      <div className="max-w-6xl mx-auto w-full px-4 pt-4 hidden sm:block">
        <nav className="inline-flex rounded-2xl bg-white p-1.5 border border-sky-100 shadow-xs gap-1">
          {(
            [
              { key: 'explore', label: '探索', icon: Compass },
              { key: 'map', label: 'マップ', icon: MapIcon },
              { key: 'register', label: '聖地登録', icon: PlusCircle },
              { key: 'profile', label: 'マイページ', icon: Award },
            ] as const
          ).map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setActiveTab(key);
                setShowSettingsView(false);
              }}
              className={`px-4 py-2 rounded-xl text-xs font-extrabold inline-flex items-center gap-2 transition cursor-pointer ${
                activeTab === key
                  ? 'bg-sky-600 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-sky-50'
              }`}
            >
              <Icon className="w-4 h-4" />
              {label}
            </button>
          ))}
        </nav>
      </div>

      {/* メイン領域 */}
      <main className="flex-1 max-w-6xl mx-auto w-full px-4 py-5">
        {showSettingsView ? (
          <SettingsPanel
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
            onBack={() => setShowSettingsView(false)}
          />
        ) : (
          <>
            {activeTab === 'explore' && (
              <div>
                {activeCompassSpot ? (
                  <CompassView
                    spot={activeCompassSpot}
                    deviceHeadingDeg={deviceHeadingDeg}
                    devicePitchDeg={devicePitchDeg}
                    isDemoMode={isDemoMode && meta.enableDemoSimulator}
                    hasLocationFix={
                      (isDemoMode && meta.enableDemoSimulator) || hasGpsFix
                    }
                    gpsError={gpsError}
                    onRetryGps={requestWebGpsFix}
                    isUnlocking={isUnlocking}
                    needsCompassPermission={needsCompassPermission}
                    errorMessage={unlockError}
                    onBack={() => {
                      setSelectedCompassSpotId(null);
                      setUnlockError(null);
                    }}
                    onRequestCompassPermission={() =>
                      void handleRequestCompassPermission()
                    }
                    onDemoApproach={() => handleDemoApproach(activeCompassSpot.id)}
                    onArriveUnlock={() =>
                      handleUnlockSpot(
                        activeCompassSpot.id,
                        activeCompassSpot.visitStatus === 'visited'
                          ? 'view_unlocked'
                          : 'arrive',
                      )
                    }
                    onGiveUpUnlock={() =>
                      handleUnlockSpot(activeCompassSpot.id, 'give_up')
                    }
                  />
                ) : (
              <div className="space-y-5">
                <div className="bg-white rounded-3xl border border-sky-100 shadow-xs p-4 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                    <select
                      value={filterMember}
                      onChange={(e) => setFilterMember(e.target.value)}
                      className="rounded-xl border border-slate-200 px-3 py-2 text-xs bg-white font-semibold"
                    >
                      <option value="">👤 全メンバー対象</option>
                      {HINATAZAKA_MEMBERS.map((m) => (
                        <option key={m.id} value={m.name}>
                          {m.name}（{m.generation}）
                        </option>
                      ))}
                    </select>

                    <select
                      value={filterCategory}
                      onChange={(e) =>
                        setFilterCategory(e.target.value as MediaCategory | '')
                      }
                      className="rounded-xl border border-slate-200 px-3 py-2 text-xs bg-white font-semibold"
                    >
                      <option value="">🎬 全媒体カテゴリ</option>
                      {Object.entries(MEDIA_CATEGORY_META).map(([key, info]) => (
                        <option key={key} value={key}>
                          {info.label}
                        </option>
                      ))}
                    </select>

                    <select
                      value={filterPrefecture}
                      onChange={(e) => setFilterPrefecture(e.target.value)}
                      className="rounded-xl border border-slate-200 px-3 py-2 text-xs bg-white font-semibold"
                    >
                      <option value="">🗾 全国（現在地から近い順）</option>
                      {meta.prefectures.map((p) => (
                        <option key={p.prefecture} value={p.prefecture}>
                          {p.prefecture}（{p.totalSpots}件）
                        </option>
                      ))}
                    </select>

                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={tagQuery}
                        onChange={(e) => setTagQuery(e.target.value)}
                        placeholder="楽曲・企画タグ検索 (例: ひなあい)"
                        className="w-full rounded-xl border border-slate-200 pl-8 pr-3 py-2 text-xs"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-1">
                    <span className="text-slate-500 font-semibold">
                      現在地から近い順に {displayedSpots.length} 件表示中（虫食い度:{' '}
                      <strong className="text-sky-700">{settings.maskLevel}</strong>）
                    </span>
                    <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={onlyUnvisited}
                        onChange={(e) => setOnlyUnvisited(e.target.checked)}
                        className="rounded text-sky-600"
                      />
                      未発見の聖地のみ表示
                    </label>
                  </div>
                </div>

                {loadingSpots ? (
                  <div className="text-center py-12 text-sm text-slate-500">
                    周辺の聖地データを検索中...
                  </div>
                ) : displayedSpots.length === 0 ? (
                  <div className="bg-white rounded-3xl p-10 text-center text-sm text-slate-500 border border-slate-100">
                    条件に一致する聖地が見つかりませんでした。フィルタを緩めてお試しください。
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {displayedSpots.slice(0, 80).map((spot) => {
                      const isVisited = spot.visitStatus === 'visited';
                      const badge = getVisitStatusBadge(
                        spot.visitStatus,
                        spot.selfDiscovered,
                      );

                      return (
                        <div
                          key={spot.id}
                          onClick={() => {
                            setUnlockError(null);
                            if (spot.isUnlocked) {
                              void handleUnlockSpot(spot.id, 'view_unlocked');
                            } else {
                              setSelectedCompassSpotId(spot.id);
                            }
                          }}
                          className={`rounded-2xl border p-4 transition flex items-center justify-between gap-3 cursor-pointer ${
                            isVisited
                              ? 'bg-sky-50/50 border-sky-200 hover:border-sky-300'
                              : 'bg-white border-slate-200 hover:border-sky-300 shadow-2xs'
                          }`}
                        >
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-[11px] font-bold text-slate-500">
                                {spot.prefecture}
                              </span>
                              <span
                                className="text-[10px] font-extrabold px-2 py-0.5 rounded-full"
                                style={{ backgroundColor: badge.bg, color: badge.fg }}
                              >
                                {badge.text}
                              </span>
                              {spot.episodeCount > 1 && (
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700">
                                  {spot.episodeCount}シーン収録
                                </span>
                              )}
                            </div>

                            <h3 className="text-base font-extrabold text-slate-900 truncate">
                              {spot.displayTitle}
                            </h3>

                            <div className="flex flex-wrap gap-1">
                              {spot.visibleMediaCategories.map((cat) => (
                                <span
                                  key={cat}
                                  className="text-[10px] font-bold px-2 py-0.5 rounded-full text-white"
                                  style={{
                                    backgroundColor: MEDIA_CATEGORY_META[cat].color,
                                  }}
                                >
                                  #{MEDIA_CATEGORY_META[cat].shortLabel}
                                </span>
                              ))}
                              {spot.visibleMembers.slice(0, 3).map((m) => (
                                <span
                                  key={m}
                                  className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-sky-50 text-sky-800 border border-sky-200"
                                >
                                  #{m}
                                </span>
                              ))}
                              {spot.visibleMembers.length > 3 && (
                                <span className="text-[10px] text-slate-400 self-center">
                                  +{spot.visibleMembers.length - 3}名
                                </span>
                              )}
                              {spot.visibleHashtags.slice(0, 2).map((t) => (
                                <span
                                  key={t}
                                  className="text-[10px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-600"
                                >
                                  #{t}
                                </span>
                              ))}
                            </div>
                          </div>

                          <div className="text-right shrink-0 space-y-2">
                            <div className="text-lg font-black text-sky-700 tabular-nums">
                              {formatDistance(spot.distanceMeters)}
                            </div>
                            <div className="flex flex-col gap-1">
                              {spot.isUnlocked ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void handleUnlockSpot(spot.id, 'view_unlocked');
                                    }}
                                    className="px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1 cursor-pointer"
                                  >
                                    詳細を見る
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setUnlockError(null);
                                      setSelectedCompassSpotId(spot.id);
                                    }}
                                    className="px-3 py-1 rounded-xl bg-white border border-sky-200 text-sky-700 text-[11px] font-bold hover:bg-sky-50 inline-flex items-center justify-center gap-1 cursor-pointer"
                                  >
                                    <Compass className="w-3 h-3" />
                                    コンパス
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setUnlockError(null);
                                    setSelectedCompassSpotId(spot.id);
                                  }}
                                  className="px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1 cursor-pointer"
                                >
                                  <Compass className="w-3.5 h-3.5" />
                                  コンパス
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {activeTab === 'map' && (
          <div className="space-y-4">
            <div className="bg-white rounded-3xl border border-sky-100 shadow-xs p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
                  <Radar className="w-5 h-5 text-sky-600" />
                  聖地マップ（達成コレクション ＆ エリアレーダー）
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {settings.mapMode === 'treasure'
                    ? '宝探しモード：正確なピンは達成済みのみ表示し、未発見スポットは大まかな水色のぼかし円でエリアを示します。'
                    : '通常マップモード：遠征の下見や効率巡礼向けに、未発見スポット（オレンジ色の ? ピン）も正確な位置を表示しています。'}
                </p>
              </div>

              <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200 text-xs font-extrabold">
                <button
                  type="button"
                  onClick={() =>
                    handleUpdateSettings({ ...settings, mapMode: 'treasure' })
                  }
                  className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                    settings.mapMode === 'treasure'
                      ? 'bg-sky-600 text-white shadow-xs'
                      : 'text-slate-600'
                  }`}
                >
                  🧭 宝探しレーダー
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleUpdateSettings({ ...settings, mapMode: 'standard' })
                  }
                  className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                    settings.mapMode === 'standard'
                      ? 'bg-amber-500 text-white shadow-xs'
                      : 'text-slate-600'
                  }`}
                >
                  📍 通常マップ全表示
                </button>
              </div>
            </div>

            <SeichiMap
              centerLat={userLat}
              centerLng={userLng}
              spots={spots}
              mapMode={settings.mapMode}
              heightClassName="h-[520px]"
              onSelectSpot={(spot) => {
                if (spot.isUnlocked) {
                  handleUnlockSpot(spot.id, 'view_unlocked');
                } else {
                  setSelectedCompassSpotId(spot.id);
                  setActiveTab('explore');
                }
              }}
            />

            <div className="bg-white rounded-3xl border border-sky-100 p-4 space-y-2.5">
              <p className="text-xs font-extrabold text-slate-700">
                🗾 エリア別の収録聖地件数（タップでその都道府県のリストへ絞り込み）
              </p>
              <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto">
                {meta.prefectures.map((p) => (
                  <button
                    key={p.prefecture}
                    type="button"
                    onClick={() => {
                      setFilterPrefecture(p.prefecture);
                      setSelectedCompassSpotId(null);
                      setActiveTab('explore');
                    }}
                    className="px-2.5 py-1 rounded-full text-xs font-semibold bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 cursor-pointer"
                  >
                    {p.prefecture} ({p.totalSpots})
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'register' && (
          <RegisterSpotPanel
            currentUser={currentUser}
            initialLat={userLat}
            initialLng={userLng}
            onRequireAuth={() => setShowAuthModal(true)}
            onSpotCreated={() => {
              fetchMeta();
              fetchSpots();
            }}
          />
        )}

        {activeTab === 'profile' && (
          <ProfilePanel
            currentUser={currentUser}
            settings={settings}
            visitBook={visitBook}
            totalSpotsCount={meta.totalSpots}
            onOpenSettings={() => setShowSettingsView(true)}
            onOpenVisitedSpot={(spotId) =>
              handleUnlockSpot(spotId, 'view_unlocked')
            }
            onOpenAuthModal={() => setShowAuthModal(true)}
            onSignOut={handleSignOut}
          />
        )}
          </>
        )}
      </main>

      {/* モバイルボトムナビ */}
      <nav className="sm:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur border-t border-sky-100 grid grid-cols-4 py-1.5 px-2">
        {(
          [
            { key: 'explore', label: '探索', icon: Compass },
            { key: 'map', label: 'マップ', icon: MapIcon },
            { key: 'register', label: '聖地登録', icon: PlusCircle },
            { key: 'profile', label: 'マイページ', icon: Award },
          ] as const
        ).map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              setActiveTab(key);
              setShowSettingsView(false);
            }}
            className={`flex flex-col items-center justify-center py-1 rounded-xl text-[11px] font-bold cursor-pointer ${
              activeTab === key ? 'text-sky-600' : 'text-slate-400'
            }`}
          >
            <Icon className="w-5 h-5 mb-0.5" />
            {label}
          </button>
        ))}
      </nav>

      {/* 解禁詳細モーダル（未訪問Adminの直接閲覧にも対応） */}
      {unlockedModalData && (
        <SpotDetailModal
          key={unlockedModalData.spot.id}
          spot={unlockedModalData.spot}
          visitEntry={visitBook[unlockedModalData.spot.id]}
          currentUser={currentUser}
          initialComments={unlockedModalData.comments}
          nearbyUnvisitedSpots={unlockedModalData.nearbyUnvisitedSpots}
          onOpenNearbyCompass={(nextSpotId) => {
            setUnlockedModalData(null);
            setUnlockError(null);
            setSelectedCompassSpotId(nextSpotId);
            setActiveTab('explore');
          }}
          onClose={() => setUnlockedModalData(null)}
          onVisitUpdated={(updated) =>
            setVisitBook((prev) => ({ ...prev, [updated.spotId]: updated }))
          }
          onSpotDeleted={() => {
            fetchMeta();
            fetchSpots();
          }}
        />
      )}

      {/* 到着お祝いクラッカー演出（#28） */}
      {celebrationData && (
        <ArrivalCelebration
          spotTitle={celebrationData.spotTitle}
          prefecture={celebrationData.prefecture}
          selfDiscovered={celebrationData.selfDiscovered}
          onFinish={handleCelebrationFinish}
        />
      )}

      {/* アカウント連携・ログインモーダル */}
      {showAuthModal && (
        <AuthModal
          currentUser={currentUser}
          oauthProviders={meta.oauthProviders}
          onClose={() => setShowAuthModal(false)}
        />
      )}
    </div>
  );
}
