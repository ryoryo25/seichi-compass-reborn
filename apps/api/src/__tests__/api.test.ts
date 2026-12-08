import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { type R2LikeBucket, resolveRepository } from '@seichi/db';
import {
  ApiMetaResponseSchema,
  haversineDistanceMeters,
  MaskedSpotSummarySchema,
  RADAR_CIRCLE_RADIUS_METERS,
  RADAR_MAX_OFFSET_METERS,
  ResolvedLocationResponseSchema,
} from '@seichi/shared';
import { type ApiBindings, apiApp, resolveSafeMobileRedirect } from '../app.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const localDataDir = path.resolve(__dirname, '../../../../.local-data');
const hadLocalDataBefore = fs.existsSync(localDataDir);

after(() => {
  if (!hadLocalDataBefore && fs.existsSync(localDataDir)) {
    fs.rmSync(localDataDir, { recursive: true, force: true });
  }
});

function createMemoryR2Bucket(): R2LikeBucket & { keys: () => string[] } {
  const store = new Map<string, { bytes: Uint8Array; contentType?: string }>();
  return {
    keys: () => Array.from(store.keys()),
    async put(key, value, options) {
      const bytes =
        value instanceof Uint8Array ? new Uint8Array(value) : new Uint8Array(value);
      store.set(key, {
        bytes,
        contentType: options?.httpMetadata?.contentType,
      });
    },
    async get(key) {
      const item = store.get(key);
      if (!item) return null;
      return {
        async arrayBuffer() {
          return item.bytes.buffer.slice(
            item.bytes.byteOffset,
            item.bytes.byteOffset + item.bytes.byteLength,
          ) as ArrayBuffer;
        },
        httpMetadata: { contentType: item.contentType },
      };
    },
    async delete(key) {
      store.delete(key);
    },
  };
}

// 1x1 透過PNG DataURL
const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

describe('@seichi/api Hono RPC 統合テスト', () => {
  it('C-1: 開発用フラグ未設定時（本番相当）は dev-role / demo/approach が 403 でフェイルクローズになること', async () => {
    const prodEnv: ApiBindings = {};

    const metaRes = await apiApp.request('https://seichi.example/api/meta', {}, prodEnv);
    assert.equal(metaRes.status, 200);
    const metaJson = ApiMetaResponseSchema.parse(await metaRes.json());
    assert.equal(metaJson.allowDevRoleSwitch, false);
    assert.equal(metaJson.enableDemoSimulator, false);

    const sessionRes = await apiApp.request(
      'https://seichi.example/api/auth/session',
      { method: 'POST' },
      prodEnv,
    );
    const sessionData = (await sessionRes.json()) as { sessionToken: string };

    const devRoleRes = await apiApp.request(
      'https://seichi.example/api/me/dev-role',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionData.sessionToken}`,
        },
        body: JSON.stringify({ role: 'admin' }),
      },
      prodEnv,
    );
    assert.equal(devRoleRes.status, 403);

    const demoRes = await apiApp.request(
      'https://seichi.example/api/demo/approach/spot_gme98q_0',
      { method: 'POST' },
      prodEnv,
    );
    assert.equal(demoRes.status, 403);
  });

  it('C-3: /api/locations/resolve のレスポンスがモバイル・Web共通スキーマと一致すること', async () => {
    const res = await apiApp.request(
      'https://seichi.example/api/locations/resolve',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          input:
            'https://www.google.com/maps/place/%E6%A8%AA%E6%B5%9C%E3%82%B9%E3%82%BF%E3%82%B8%E3%82%A2%E3%83%A0/@35.443,139.638,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d35.443221!4d139.640108',
        }),
      },
      {},
    );
    assert.equal(res.status, 200);
    const parsed = ResolvedLocationResponseSchema.parse(await res.json());
    assert.equal(parsed.lat, 35.443221);
    assert.equal(parsed.lng, 139.640108);
    assert.equal(parsed.placeQuery, '横浜スタジアム');
  });

  it('C-5: CORS が未許可オリジンを拒否し、許可オリジンのみ反映・HTTPS時に Secure Cookie を付与すること', async () => {
    const env: ApiBindings = {
      ALLOWED_ORIGINS: 'https://app.seichi.example',
    };

    const blockedRes = await apiApp.request(
      'https://api.seichi.example/api/meta',
      {
        headers: { Origin: 'https://evil.example' },
      },
      env,
    );
    assert.equal(blockedRes.headers.get('Access-Control-Allow-Origin'), null);

    const allowedRes = await apiApp.request(
      'https://api.seichi.example/api/auth/session',
      {
        method: 'POST',
        headers: { Origin: 'https://app.seichi.example' },
      },
      env,
    );
    assert.equal(
      allowedRes.headers.get('Access-Control-Allow-Origin'),
      'https://app.seichi.example',
    );
    assert.equal(
      allowedRes.headers.get('Access-Control-Allow-Credentials'),
      'true',
    );
    const setCookieHeader = allowedRes.headers.get('Set-Cookie') ?? '';
    assert.ok(setCookieHeader.includes('HttpOnly'));
    assert.ok(setCookieHeader.includes('Secure'));
  });

  it('H-1 / H-5 / M-4: treasure検索の座標秘匿・レーダー円包含・タグ非表示時の推しメン通知一致・単体summary取得', async () => {
    const searchRes = await apiApp.request(
      'https://seichi.example/api/spots/search',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lat: 35.6626,
          lng: 139.7038,
          limit: 25,
          maskLevel: 'normal',
          tagVisibility: 'none',
          mapMode: 'treasure',
          notificationMembers: ['小坂菜緒'],
        }),
      },
      {},
    );
    assert.equal(searchRes.status, 200);
    const { spots } = (await searchRes.json()) as { spots: unknown[] };
    assert.ok(spots.length > 0);

    for (const raw of spots) {
      const s = MaskedSpotSummarySchema.parse(raw);
      assert.equal(s.exactLat, undefined);
      assert.equal(s.exactLng, undefined);
      assert.deepEqual(s.visibleMembers, []);
      assert.equal(typeof s.matchesNotificationMembers, 'boolean');
    }

    // 単体サマリ取得 (H-5) & standard モードとの比較でレーダー円包含確認 (H-1)
    const targetId = (spots[0] as { id: string }).id;
    const summaryTreasureRes = await apiApp.request(
      `https://seichi.example/api/spots/${encodeURIComponent(targetId)}/summary?lat=35.6626&lng=139.7038&mapMode=treasure`,
      {},
      {},
    );
    assert.equal(summaryTreasureRes.status, 200);
    const treasureSummary = MaskedSpotSummarySchema.parse(
      ((await summaryTreasureRes.json()) as { spot: unknown }).spot,
    );

    const summaryStdRes = await apiApp.request(
      `https://seichi.example/api/spots/${encodeURIComponent(targetId)}/summary?lat=35.6626&lng=139.7038&mapMode=standard`,
      {},
      {},
    );
    const stdSummary = MaskedSpotSummarySchema.parse(
      ((await summaryStdRes.json()) as { spot: unknown }).spot,
    );
    assert.ok(stdSummary.exactLat !== undefined && stdSummary.exactLng !== undefined);

    const offsetDist = haversineDistanceMeters(
      stdSummary.exactLat!,
      stdSummary.exactLng!,
      treasureSummary.radarLat,
      treasureSummary.radarLng,
    );
    assert.ok(offsetDist <= RADAR_MAX_OFFSET_METERS + 2);
    assert.ok(offsetDist < RADAR_CIRCLE_RADIUS_METERS);
  });

  it('認証・解禁・R2非公開写真の本人限定認可・ゲスト記録引き継ぎ・スポット削除時のR2クリーンアップ (M-3)', async () => {
    const bucket = createMemoryR2Bucket();
    const env: ApiBindings = {
      ALBUM_BUCKET: bucket,
      ALLOW_DEV_ROLE_SWITCH: 'true',
      ENABLE_DEMO_SIMULATOR: 'true',
    };

    // 1. ゲストセッション作成
    const guestSessionRes = await apiApp.request(
      'https://seichi.example/api/auth/session',
      { method: 'POST' },
      env,
    );
    const guestSession = (await guestSessionRes.json()) as {
      sessionToken: string;
    };

    // 2. 新規テスト用アカウントで専用スポットを作成して削除テストにも使うため、まず別ユーザーを用意
    const otherSessionRes = await apiApp.request(
      'https://seichi.example/api/auth/session',
      { method: 'POST' },
      env,
    );
    const otherSession = (await otherSessionRes.json()) as {
      sessionToken: string;
    };

    // 3. ゲストがデモ接近座標を使って聖地を正規解禁 (arrive)
    const approachRes = await apiApp.request(
      'https://seichi.example/api/demo/approach/spot_gme98q_0',
      { method: 'POST' },
      env,
    );
    assert.equal(approachRes.status, 200);
    const nearPos = (await approachRes.json()) as { lat: number; lng: number };

    const unlockRes = await apiApp.request(
      'https://seichi.example/api/spots/spot_gme98q_0/unlock',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${guestSession.sessionToken}`,
        },
        body: JSON.stringify({
          userLat: nearPos.lat,
          userLng: nearPos.lng,
          mode: 'arrive',
          mapMode: 'treasure',
        }),
      },
      env,
    );
    assert.equal(unlockRes.status, 200);
    const unlockData = (await unlockRes.json()) as {
      visit: { status: string; selfDiscovered: boolean };
    };
    assert.equal(unlockData.visit.status, 'visited');
    assert.equal(unlockData.visit.selfDiscovered, true);

    // 4. ゲストが自分専用の非公開写真を保存（privatePhotoVersion の変化も確認）
    const putPhotoRes = await apiApp.request(
      'https://seichi.example/api/me/visits/spot_gme98q_0/photo',
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${guestSession.sessionToken}`,
        },
        body: JSON.stringify({ dataUrl: TINY_PNG_DATA_URL }),
      },
      env,
    );
    assert.equal(putPhotoRes.status, 200);
    const putPhotoData = (await putPhotoRes.json()) as {
      visit: { privatePhotoVersion?: string };
    };
    assert.ok(putPhotoData.visit.privatePhotoVersion);
    assert.equal(bucket.keys().length, 1);

    // ゲスト設定を変更しておく（OAuthアカウント結合時に未カスタマイズアカウントへ引き継がれるか確認）
    await apiApp.request(
      'https://seichi.example/api/me/settings',
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${guestSession.sessionToken}`,
        },
        body: JSON.stringify({
          maskLevel: 'hard',
          tagVisibility: 'media_only',
          mapMode: 'treasure',
          notificationMode: 'out_and_about',
          notificationRadiusMeters: 500,
          notificationCooldownHours: 72,
          notificationMembers: ['小坂菜緒'],
          publicProfileStats: true,
          defaultPublicComment: true,
          nickname: 'ゲスト探索者A',
        }),
      },
      env,
    );

    // 5. 他ユーザーからは非公開写真を取得できないこと (404)
    const forbiddenPhotoRes = await apiApp.request(
      'https://seichi.example/api/me/visits/spot_gme98q_0/photo',
      {
        headers: { Authorization: `Bearer ${otherSession.sessionToken}` },
      },
      env,
    );
    assert.equal(forbiddenPhotoRes.status, 404);

    // 6. メール/パスワード認証は410で廃止済。OAuthアカウントへゲスト記録とR2写真を /auth/merge-guest で引き継ぎできること
    const legacySignupRes = await apiApp.request(
      'https://seichi.example/api/auth/signup',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: '旧登録テスト',
          email: 'legacy@seichi.example',
          password: 'password1234',
        }),
      },
      env,
    );
    assert.equal(legacySignupRes.status, 410);

    const legacySigninRes = await apiApp.request(
      'https://seichi.example/api/auth/signin',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'legacy@seichi.example',
          password: 'password1234',
        }),
      },
      env,
    );
    assert.equal(legacySigninRes.status, 410);

    // 匿名ユーザーからの merge-guest は 403 になること
    const anonMergeRes = await apiApp.request(
      'https://seichi.example/api/auth/merge-guest',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${otherSession.sessionToken}`,
        },
        body: JSON.stringify({ guestSessionToken: guestSession.sessionToken }),
      },
      env,
    );
    assert.equal(anonMergeRes.status, 403);

    // OAuth認証済みアカウントをテスト用に作成し、ゲストの訪問記録・R2写真を自動引き継ぎ
    const uniqueEmail = `test_${Date.now()}@seichi.example`;
    const oauthSession = await resolveRepository().signUpOrLinkEmail({
      name: 'テストおひさま',
      email: uniqueEmail,
      password: 'oauth-only-test-secret',
    });

    const mergeRes = await apiApp.request(
      'https://seichi.example/api/auth/merge-guest',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${oauthSession.sessionToken}`,
        },
        body: JSON.stringify({ guestSessionToken: guestSession.sessionToken }),
      },
      env,
    );
    assert.equal(mergeRes.status, 200);
    const mergeData = (await mergeRes.json()) as {
      merged: boolean;
      user: {
        name: string;
        settings: {
          maskLevel: string;
          nickname: string;
        };
      };
      visits: Record<string, { hasPrivatePhoto: boolean }>;
    };
    assert.equal(mergeData.merged, true);
    assert.equal(mergeData.user.name, 'テストおひさま');
    assert.equal(mergeData.user.settings.nickname, 'テストおひさま');
    assert.equal(mergeData.user.settings.maskLevel, 'hard');
    assert.equal(mergeData.visits.spot_gme98q_0?.hasPrivatePhoto, true);

    // ゲスト側の探索・通知設定が引き継がれていること
    const postMergeSessionRes = await apiApp.request(
      'https://seichi.example/api/auth/session',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${oauthSession.sessionToken}` },
      },
      env,
    );
    const postMergeSession = (await postMergeSessionRes.json()) as {
      user: {
        settings: {
          maskLevel: string;
          notificationMembers: string[];
        };
      };
    };
    assert.equal(postMergeSession.user.settings.maskLevel, 'hard');
    assert.deepEqual(postMergeSession.user.settings.notificationMembers, [
      '小坂菜緒',
    ]);

    const signupData = {
      sessionToken: oauthSession.sessionToken,
      visits: mergeData.visits,
    };

    // 引き継ぎ後の新セッショントークンで本人写真を取得できること (200)
    const ownerPhotoRes = await apiApp.request(
      'https://seichi.example/api/me/visits/spot_gme98q_0/photo',
      {
        headers: { Authorization: `Bearer ${signupData.sessionToken}` },
      },
      env,
    );
    assert.equal(ownerPhotoRes.status, 200);
    assert.equal(ownerPhotoRes.headers.get('Content-Type'), 'image/png');
    assert.equal(ownerPhotoRes.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal(
      ownerPhotoRes.headers.get('Content-Security-Policy'),
      "default-src 'none'; sandbox",
    );

    // 6b. SVG (Stored XSS) および偽装マジックバイト画像の拒否・未訪問スポットへのR2先行書き込み防止 (C-1)
    const svgDataUrl =
      'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciPjxzY3JpcHQ+YWxlcnQoMSk8L3NjcmlwdD48L3N2Zz4=';
    const svgUploadRes = await apiApp.request(
      'https://seichi.example/api/me/visits/spot_gme98q_0/photo',
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${signupData.sessionToken}`,
        },
        body: JSON.stringify({ dataUrl: svgDataUrl }),
      },
      env,
    );
    assert.equal(svgUploadRes.status, 400);

    const fakePngDataUrl = 'data:image/png;base64,dGVzdC1ub3QtYS1wbmctZmlsZQ==';
    const fakeMagicRes = await apiApp.request(
      'https://seichi.example/api/me/visits/spot_gme98q_0/photo',
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${signupData.sessionToken}`,
        },
        body: JSON.stringify({ dataUrl: fakePngDataUrl }),
      },
      env,
    );
    assert.equal(fakeMagicRes.status, 400);

    // 未訪問スポットに対する写真アップロードは R2 へ一切書き込まずに 404 を返すこと
    const keysBeforeUnvisited = bucket.keys().length;
    const unvisitedPhotoRes = await apiApp.request(
      'https://seichi.example/api/me/visits/unvisited_spot_999/photo',
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${signupData.sessionToken}`,
        },
        body: JSON.stringify({ dataUrl: TINY_PNG_DATA_URL }),
      },
      env,
    );
    assert.equal(unvisitedPhotoRes.status, 404);
    assert.equal(bucket.keys().length, keysBeforeUnvisited);

    // 6c. 未認証/ゲストによる課金検索API・重複照会APIの遮断 (C-3 / M-1) および CSRF 防御 (H-3)
    const anonSearchRes = await apiApp.request(
      'https://seichi.example/api/locations/search?q=渋谷駅',
      {},
      env,
    );
    assert.equal(anonSearchRes.status, 401);

    const anonDupRes = await apiApp.request(
      'https://seichi.example/api/spots/duplicates?lat=35.6626&lng=139.7038',
      {},
      env,
    );
    assert.equal(anonDupRes.status, 401);

    const csrfSignoutRes = await apiApp.request(
      'https://seichi.example/api/auth/signout',
      {
        method: 'POST',
        headers: {
          Origin: 'https://evil.example',
          Cookie: `seichi_session=${signupData.sessionToken}`,
        },
      },
      env,
    );
    assert.equal(csrfSignoutRes.status, 403);

    // 6d. ギブアップ解禁時は公開コメント不可 & 投稿者名のサーバー側強制 (M-2)
    await apiApp.request(
      'https://seichi.example/api/spots/spot_gme98q_0/unlock',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${otherSession.sessionToken}`,
        },
        body: JSON.stringify({
          userLat: 35.0,
          userLng: 135.0,
          mode: 'give_up',
          mapMode: 'treasure',
        }),
      },
      env,
    );
    const giveUpPublicCommentRes = await apiApp.request(
      'https://seichi.example/api/spots/spot_gme98q_0/comments',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${otherSession.sessionToken}`,
        },
        body: JSON.stringify({
          authorName: 'なりすまし運営',
          content: '現地に行かずに公開スパム',
          isPublic: true,
        }),
      },
      env,
    );
    assert.equal(giveUpPublicCommentRes.status, 403);

    const visitedCommentRes = await apiApp.request(
      'https://seichi.example/api/spots/spot_gme98q_0/comments',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${signupData.sessionToken}`,
        },
        body: JSON.stringify({
          authorName: '偽装ニックネーム',
          content: '現地到着済みユーザーのコメント',
          isPublic: true,
        }),
      },
      env,
    );
    assert.equal(visitedCommentRes.status, 200);
    const postedComment = (
      (await visitedCommentRes.json()) as {
        comment: { id: string; authorName: string };
      }
    ).comment;
    assert.equal(postedComment.authorName, 'テストおひさま');

    // 7. テスト用スポット新規作成 -> 訪問&写真保存 -> Admin削除でR2オブジェクトも連動削除されること
    const createSpotRes = await apiApp.request(
      'https://seichi.example/api/spots',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${signupData.sessionToken}`,
        },
        body: JSON.stringify({
          title: '統合テスト一時スポット',
          lat: 35.123456,
          lng: 139.123456,
          arrivalRadiusMeters: 80,
          mediaCategory: 'youtube',
          description: '統合テスト用のエピソード',
          members: ['小坂菜緒'],
          hashtags: ['テスト'],
        }),
      },
      env,
    );
    assert.equal(createSpotRes.status, 200);
    const createdSpot = (
      (await createSpotRes.json()) as { spot: { id: string } }
    ).spot;

    await apiApp.request(
      `https://seichi.example/api/spots/${createdSpot.id}/unlock`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${signupData.sessionToken}`,
        },
        body: JSON.stringify({
          userLat: 35.123456,
          userLng: 139.123456,
          mode: 'arrive',
          mapMode: 'treasure',
        }),
      },
      env,
    );
    await apiApp.request(
      `https://seichi.example/api/me/visits/${createdSpot.id}/photo`,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${signupData.sessionToken}`,
        },
        body: JSON.stringify({ dataUrl: TINY_PNG_DATA_URL }),
      },
      env,
    );
    assert.equal(bucket.keys().length, 2);

    // Admin 昇格（開発フラグ有効環境）して一時スポットを削除
    await apiApp.request(
      'https://seichi.example/api/me/dev-role',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${signupData.sessionToken}`,
        },
        body: JSON.stringify({ role: 'admin' }),
      },
      env,
    );

    const delRes = await apiApp.request(
      `https://seichi.example/api/admin/spots/${createdSpot.id}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${signupData.sessionToken}` },
      },
      env,
    );
    assert.equal(delRes.status, 200);
    // 削除されたスポットに紐づくR2キーがクリーンアップされ、元の1件のみ残ること
    assert.equal(bucket.keys().length, 1);
  });

  it('モバイルOAuthリダイレクト検証・oauth-bridgeエラー遷移・excludeUnlocked・スポット基準nearbyUnvisitedSpots', async () => {
    // 1. resolveSafeMobileRedirect のフェイルクローズとフラグメント除去
    assert.equal(
      resolveSafeMobileRedirect('seichicompass://auth/callback'),
      'seichicompass://auth/callback',
    );
    assert.equal(
      resolveSafeMobileRedirect('seichicompass://auth/callback#injected=1'),
      'seichicompass://auth/callback',
    );
    assert.equal(
      resolveSafeMobileRedirect('https://evil.example/steal'),
      'seichicompass://auth/callback',
    );
    // NODE_ENV が development 以外（未設定含む）では exp:// も拒否される
    assert.equal(
      resolveSafeMobileRedirect('exp://192.168.1.5:8081/--/auth/callback'),
      'seichicompass://auth/callback',
    );

    // 2. oauth-bridge がモバイルエラー時にディープリンクへリダイレクトしCookieを破棄すること
    const mobileErrRes = await apiApp.request(
      'https://seichi.example/api/auth/oauth-bridge?error=access_denied',
      {
        headers: {
          Cookie:
            'seichi_oauth_client=mobile; seichi_oauth_redirect=seichicompass%3A%2F%2Fauth%2Fcallback; seichi_oauth_guest=tok_dummy',
        },
      },
      {},
    );
    assert.equal(mobileErrRes.status, 302);
    assert.equal(
      mobileErrRes.headers.get('Location'),
      'seichicompass://auth/callback#error=access_denied',
    );

    // Webエラー時は /?auth_error=... へ戻ること
    const webErrRes = await apiApp.request(
      'https://seichi.example/api/auth/oauth-bridge?error=account_not_linked',
      {},
      {},
    );
    assert.equal(webErrRes.status, 302);
    assert.equal(
      webErrRes.headers.get('Location'),
      '/?auth_error=account_not_linked',
    );

    // 3. unlockSpot が対象スポット基準（東京駅ではなく現地スポット周辺）の nearbyUnvisitedSpots を返し、excludeUnlocked で除外されること
    const sessionRes = await apiApp.request(
      'https://seichi.example/api/auth/session',
      { method: 'POST' },
      {},
    );
    const sessionData = (await sessionRes.json()) as { sessionToken: string };
    const unlockRes = await apiApp.request(
      'https://seichi.example/api/spots/spot_gme98q_0/unlock',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionData.sessionToken}`,
        },
        body: JSON.stringify({
          userLat: 35.665242,
          userLng: 139.705812,
          mode: 'give_up',
          mapMode: 'treasure',
        }),
      },
      {},
    );
    assert.equal(unlockRes.status, 200);
    const unlockJson = (await unlockRes.json()) as {
      nearbyUnvisitedSpots?: Array<{ id: string; distanceMeters: number }>;
    };
    assert.ok(Array.isArray(unlockJson.nearbyUnvisitedSpots));
    assert.ok(
      unlockJson.nearbyUnvisitedSpots.every(
        (s) => s.id !== 'spot_gme98q_0' && s.distanceMeters <= 1000,
      ),
    );

    const excludedSearchRes = await apiApp.request(
      'https://seichi.example/api/spots/search',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionData.sessionToken}`,
        },
        body: JSON.stringify({
          lat: 35.665242,
          lng: 139.705812,
          limit: 5,
          excludeUnlocked: true,
        }),
      },
      {},
    );
    assert.equal(excludedSearchRes.status, 200);
    const excludedSearchJson = (await excludedSearchRes.json()) as {
      spots: Array<{ id: string; isUnlocked: boolean }>;
    };
    assert.equal(excludedSearchJson.spots.length, 5);
    assert.ok(
      excludedSearchJson.spots.every(
        (s) => s.id !== 'spot_gme98q_0' && !s.isUnlocked,
      ),
    );
  });

  it('非公開設定・表示名保持とHTTPSログアウト時の__Secure-Cookie削除を検証する', async () => {
    const account = await resolveRepository().signUpOrLinkEmail({
      name: 'Google表示名ユーザー',
      email: `privacy_${Date.now()}@seichi.example`,
      password: 'oauth-only-test-secret',
    });

    // 既存アカウントで統計非公開・コメント既定OFFのみ変更（他はデフォルトのまま）
    const putSettingsRes = await apiApp.request(
      'https://seichi.example/api/me/settings',
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${account.sessionToken}`,
        },
        body: JSON.stringify({
          maskLevel: 'normal',
          tagVisibility: 'all',
          mapMode: 'treasure',
          notificationMode: 'power_save',
          notificationRadiusMeters: 300,
          notificationCooldownHours: 24,
          notificationMembers: [],
          publicProfileStats: false,
          defaultPublicComment: false,
          nickname: 'Google表示名ユーザー',
        }),
      },
      {},
    );
    assert.equal(putSettingsRes.status, 200);

    // 2台目ブラウザ等で初期設定のままの匿名ゲストを作成し統合しても、非公開設定・名前が維持されること
    const guestRes = await apiApp.request(
      'https://seichi.example/api/auth/session',
      { method: 'POST' },
      {},
    );
    const guest = (await guestRes.json()) as { sessionToken: string };

    const mergeRes = await apiApp.request(
      'https://seichi.example/api/auth/merge-guest',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${account.sessionToken}`,
        },
        body: JSON.stringify({ guestSessionToken: guest.sessionToken }),
      },
      {},
    );
    assert.equal(mergeRes.status, 200);
    const mergeData = (await mergeRes.json()) as {
      user: {
        name: string;
        publicProfileStats: boolean;
        settings: {
          publicProfileStats: boolean;
          defaultPublicComment: boolean;
          nickname: string;
        };
      };
    };
    assert.equal(mergeData.user.name, 'Google表示名ユーザー');
    assert.equal(mergeData.user.publicProfileStats, false);
    assert.equal(mergeData.user.settings.publicProfileStats, false);
    assert.equal(mergeData.user.settings.defaultPublicComment, false);

    // HTTPS環境でのサインアウトは __Secure-better-auth.session_token も削除すること
    const signoutRes = await apiApp.request(
      'https://seichi.example/api/auth/signout',
      {
        method: 'POST',
        headers: {
          Cookie:
            'seichi_session=dummy; __Secure-better-auth.session_token=dummy2',
        },
      },
      {},
    );
    assert.equal(signoutRes.status, 200);
    const setCookies =
      typeof signoutRes.headers.getSetCookie === 'function'
        ? signoutRes.headers.getSetCookie()
        : [signoutRes.headers.get('set-cookie') ?? ''];
    const joinedCookies = setCookies.join('\n');
    assert.match(joinedCookies, /seichi_session=;/);
    assert.match(joinedCookies, /better-auth\.session_token=;/);
    assert.match(joinedCookies, /__Secure-better-auth\.session_token=;/);
    assert.match(joinedCookies, /__Secure-better-auth\.session_token=;[^\n]*Secure/i);
  });
});
