import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ALBUM_PHOTO_COMPRESSION_STEPS,
  calculateBearingDeg,
  canSubmitPrivateMemo,
  computeResizedDimensions,
  createProximityNotificationCoordinator,
  estimateBase64ByteLength,
  estimatePrefecture,
  extractMembersFromText,
  getBlurredRadarPoint,
  getCompassProximityTier,
  hasSavedPrivateMemo,
  haversineDistanceMeters,
  type MaskedSpotSummary,
  maskSpotTitle,
  mergeCandidatesIntoSpots,
  parseCsvToCandidates,
  parseGoogleMapsUrl,
  parseKmlToCandidates,
  type ProximityNotifyState,
  RADAR_CIRCLE_RADIUS_METERS,
  sanitizeOgText,
  validateAndParseReferenceUrl,
} from '../index.ts';

const MASK_CHARS = new Set(['〇', '△', '＊', '？']);

describe('maskSpotTitle (deterministic seeded masking)', () => {
  it('returns identical masked strings across repeated calls (prevents reload leaks)', () => {
    const first = maskSpotTitle('spot_123', 'キャットストリート', 'normal');
    const second = maskSpotTitle('spot_123', 'キャットストリート', 'normal');
    assert.equal(first, second);
  });

  it('maintains strict subset revelation from hard -> normal -> easy', () => {
    const title = '横浜スタジアム正面ゲート前';
    const hard = Array.from(maskSpotTitle('spot_abc', title, 'hard'));
    const normal = Array.from(maskSpotTitle('spot_abc', title, 'normal'));
    const easy = Array.from(maskSpotTitle('spot_abc', title, 'easy'));
    const full = Array.from(maskSpotTitle('spot_abc', title, 'full'));

    // full masks every maskable char
    assert.ok(full.every((ch) => MASK_CHARS.has(ch)));

    // Any character visible in hard MUST also be visible in normal and easy
    hard.forEach((ch, idx) => {
      if (!MASK_CHARS.has(ch)) {
        assert.equal(normal[idx], ch);
        assert.equal(easy[idx], ch);
      }
    });
    normal.forEach((ch, idx) => {
      if (!MASK_CHARS.has(ch)) {
        assert.equal(easy[idx], ch);
      }
    });
  });
});

describe('parseGoogleMapsUrl & validateAndParseReferenceUrl', () => {
  it('prioritizes !3d!4d exact pin coords over @lat,lng viewport center', () => {
    const url =
      'https://www.google.com/maps/place/調布駅/@35.650000,139.540000,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d35.651821!4d139.544612';
    const parsed = parseGoogleMapsUrl(url);
    assert.equal(parsed.sourceType, 'pin_3d4d');
    assert.equal(parsed.lat, 35.651821);
    assert.equal(parsed.lng, 139.544612);
    assert.equal(parsed.placeQuery, '調布駅');
  });

  it('blocks non-HTTPS and SSRF private IPs while extracting YouTube timestamps', () => {
    assert.equal(validateAndParseReferenceUrl('javascript:alert(1)').ok, false);
    assert.equal(validateAndParseReferenceUrl('http://example.com').ok, false);
    assert.equal(validateAndParseReferenceUrl('https://127.0.0.1/admin').ok, false);
    assert.equal(validateAndParseReferenceUrl('https://192.168.1.1/test').ok, false);
    assert.equal(validateAndParseReferenceUrl('https://[::ffff:127.0.0.1]/').ok, false);
    assert.equal(validateAndParseReferenceUrl('https://[::ffff:169.254.169.254]/').ok, false);
    assert.equal(validateAndParseReferenceUrl('https://[fc00::1]/').ok, false);
    assert.equal(validateAndParseReferenceUrl('https://2130706433/').ok, false);

    const yt = validateAndParseReferenceUrl('https://youtu.be/7njC5lgL61c?t=2m22s');
    assert.equal(yt.ok, true);
    if (yt.ok) {
      assert.equal(yt.trustTier, 'youtube');
      assert.equal(yt.youtubeVideoId, '7njC5lgL61c');
      assert.equal(yt.videoStartSec, 142);
    }
  });
});

describe('Geodesic math & member/KML/CSV extraction', () => {
  it('computes accurate Haversine distance, bearing, radar bounds, and border prefectures', () => {
    const dist = haversineDistanceMeters(35.6652, 139.7058, 35.6656, 139.7058);
    assert.ok(dist >= 40 && dist <= 50);
    const bearingNorth = calculateBearingDeg(35.0, 139.0, 36.0, 139.0);
    assert.ok(bearingNorth < 1 || bearingNorth > 359);

    // H-4: Borderline cities must map to their true prefecture
    assert.equal(estimatePrefecture(31.911, 131.423), '宮崎県');
    assert.equal(estimatePrefecture(35.314714, 138.912526), '静岡県'); // 御殿場市体育館
    assert.equal(estimatePrefecture(35.996, 138.148, '公立諏訪東京理科大学'), '長野県');
    assert.equal(estimatePrefecture(36.248, 138.477), '長野県'); // 佐久
    assert.equal(estimatePrefecture(35.653, 139.902), '千葉県'); // 浦安
    assert.equal(estimatePrefecture(35.579, 139.573), '神奈川県'); // 川崎市宮前区鷺沼

    // H-1: Every blurred radar center must keep the true spot strictly inside RADAR_CIRCLE_RADIUS_METERS
    for (let i = 0; i < 200; i++) {
      const { radarLat, radarLng } = getBlurredRadarPoint(
        `spot_test_${i}`,
        35.6812,
        139.7671,
      );
      const offsetDist = haversineDistanceMeters(35.6812, 139.7671, radarLat, radarLng);
      assert.ok(
        offsetDist <= RADAR_CIRCLE_RADIUS_METERS - 50,
        `Radar offset ${offsetDist}m exceeded safe bound`,
      );
    }
  });

  it('extracts Hinatazaka46 members (including kanji variants), strips image URLs from hashtags, and deduplicates spots', () => {
    const members = extractMembersFromText(
      '日向坂ちゃんねるで松田好花と山下葉留花と斎藤京子が訪れたカフェ',
    );
    assert.deepEqual(members.sort(), ['山下葉留花', '松田好花', '齊藤京子'].sort());

    const kml = `<?xml version="1.0" encoding="UTF-8"?>
      <kml><Document><Folder><name>日向ちゃんねる関連</name>
        <Placemark><name>テストカフェ</name><description>松田好花が訪問 https://youtu.be/abc12345?t=30</description><ExtendedData><Data name="題名"><value>https://mymaps.usercontent.google.com/hostedimage/verylongtoken1234567890</value></Data></ExtendedData><Point><coordinates>139.7058,35.6652,0</coordinates></Point></Placemark>
        <Placemark><name>テストカフェ</name><description>正源司陽子も別動画で訪問</description><Point><coordinates>139.70585,35.66522,0</coordinates></Point></Placemark>
      </Folder></Document></kml>`;

    const candidates = parseKmlToCandidates(kml);
    assert.equal(candidates.length, 2);
    assert.ok(
      candidates[0]!.hashtags.every((t) => !t.includes('http') && t.length <= 32),
    );
    const merged = mergeCandidatesIntoSpots(candidates);
    assert.equal(merged.addedSpots, 1);
    assert.equal(merged.mergedEpisodes, 1);
    assert.equal(merged.spots[0]?.episodes.length, 2);

    const csv = `title,lat,lng,mediaCategory,description,referenceUrl,members,hashtags
晴海橋公園,35.6528,139.7918,ドラマ,声春っ！ロケ地,https://www.hinatazaka46.com/,佐々木美玲|丹生明里,声春っ`;
    const csvParsed = parseCsvToCandidates(csv);
    assert.equal(csvParsed.length, 1);
    assert.ok(csvParsed[0]?.members.includes('佐々木美玲'));
  });

  it('assigns tightened arrival radii (40/70/120m) and computes compass proximity tiers', () => {
    const radiusMerged = mergeCandidatesIntoSpots([
      {
        title: '渋谷カフェ',
        lat: 35.661,
        lng: 139.701,
        mediaCategory: 'youtube',
        description: 'テスト',
        members: [],
        hashtags: [],
      },
      {
        title: '晴海橋公園',
        lat: 35.6528,
        lng: 139.7918,
        mediaCategory: 'mv',
        description: 'テスト',
        members: [],
        hashtags: [],
      },
      {
        title: '東京ドーム',
        lat: 35.7056,
        lng: 139.7519,
        mediaCategory: 'live_stage',
        description: 'テスト',
        members: [],
        hashtags: [],
      },
    ]);
    assert.equal(radiusMerged.spots[0]?.arrivalRadiusMeters, 40);
    assert.equal(radiusMerged.spots[1]?.arrivalRadiusMeters, 70);
    assert.equal(radiusMerged.spots[2]?.arrivalRadiusMeters, 120);

    assert.equal(getCompassProximityTier(35, 40).tier, 'arrived');
    assert.equal(getCompassProximityTier(40, 40).signalStrength, 4);
    assert.equal(getCompassProximityTier(90, 40).tier, 'hot');
    assert.equal(getCompassProximityTier(250, 40).tier, 'warm');
    assert.equal(getCompassProximityTier(600, 40).tier, 'far');
  });
});

function makeMockSpot(id: string, distanceMeters: number): MaskedSpotSummary {
  return {
    id,
    displayTitle: `〇〇${id}`,
    prefecture: '東京都',
    episodeCount: 1,
    arrivalRadiusMeters: 40,
    distanceMeters,
    bearingDeg: 0,
    radarLat: 35.68,
    radarLng: 139.76,
    visibleMediaCategories: ['mv'],
    visibleMembers: [],
    visibleHashtags: [],
    isUnlocked: false,
    visitStatus: 'unvisited',
    selfDiscovered: false,
    matchesNotificationMembers: true,
  };
}

describe('Proximity notification deduplication (#26)', () => {
  it('allows only one notification when multiple triggers fire concurrently', async () => {
    let nowMs = 1_000_000_000;
    let stored: ProximityNotifyState = { lastGlobalTsMs: 0, cooldownMap: {} };
    let sentCalls = 0;

    const coordinator = createProximityNotificationCoordinator({
      now: () => nowMs,
      readState: async () => stored,
      writeState: async (next) => {
        stored = next;
      },
    });

    const trigger = () =>
      coordinator.tryNotify({
        radiusMeters: 300,
        cooldownHours: 24,
        fetchSpots: async () => {
          await new Promise((r) => setTimeout(r, 15));
          return [makeMockSpot('spot_1', 120), makeMockSpot('spot_2', 200)];
        },
        sendNotification: async () => {
          sentCalls += 1;
        },
      });

    const outcomes = await Promise.all([trigger(), trigger(), trigger()]);
    assert.equal(sentCalls, 1);
    assert.equal(outcomes.filter((o) => o.sent).length, 1);
    assert.equal(
      outcomes.filter((o) => !o.sent && o.reason === 'in_flight').length,
      2,
    );

    // Immediate subsequent call after completion is blocked by global cooldown
    nowMs += 5_000;
    const second = await trigger();
    assert.equal(second.sent, false);
    if (!second.sent) {
      assert.equal(second.reason, 'global_cooldown');
    }
    assert.equal(sentCalls, 1);
  });

  it('does not consume global cooldown when no candidates are nearby and respects external mark', async () => {
    let nowMs = 2_000_000_000;
    let stored: ProximityNotifyState = { lastGlobalTsMs: 0, cooldownMap: {} };
    let sentCalls = 0;

    const coordinator = createProximityNotificationCoordinator({
      now: () => nowMs,
      readState: async () => stored,
      writeState: async (next) => {
        stored = next;
      },
    });

    const emptyOutcome = await coordinator.tryNotify({
      radiusMeters: 300,
      cooldownHours: 24,
      fetchSpots: async () => [makeMockSpot('spot_far', 900)],
      sendNotification: async () => {
        sentCalls += 1;
      },
    });
    assert.equal(emptyOutcome.sent, false);
    assert.equal(stored.lastGlobalTsMs, 0);

    // Next check 10 seconds later with a nearby spot succeeds
    nowMs += 10_000;
    const nearbyOutcome = await coordinator.tryNotify({
      radiusMeters: 300,
      cooldownHours: 24,
      fetchSpots: async () => [makeMockSpot('spot_near', 150)],
      sendNotification: async () => {
        sentCalls += 1;
      },
    });
    assert.equal(nearbyOutcome.sent, true);
    assert.equal(sentCalls, 1);

    // Foreground banner marks spot_b without extending global push cooldown; getNotifiableSpots filters it out
    nowMs += 1_000;
    await coordinator.markSpotsNotifiedExternally(['spot_b'], 24, {
      nowMs,
      updateGlobalTs: false,
    });
    const fgRemaining = await coordinator.getNotifiableSpots(
      [makeMockSpot('spot_b', 100), makeMockSpot('spot_c', 120)],
      { radiusMeters: 300, cooldownHours: 24, nowMs },
    );
    assert.deepEqual(
      fgRemaining.map((s) => s.id),
      ['spot_c'],
    );

    nowMs += 31 * 60 * 1000;
    const afterWindow = await coordinator.tryNotify({
      radiusMeters: 300,
      cooldownHours: 24,
      fetchSpots: async () => [makeMockSpot('spot_b', 100)],
      sendNotification: async () => {
        sentCalls += 1;
      },
    });
    assert.equal(afterWindow.sent, false);
    assert.equal(sentCalls, 1);
  });

  it('prevents stale overwrite when markSpotsNotifiedExternally runs during fetchSpots and avoids consuming cooldown on send failure', async () => {
    let nowMs = 3_000_000_000;
    let stored: ProximityNotifyState = { lastGlobalTsMs: 0, cooldownMap: {} };
    let sentCalls = 0;

    const coordinator = createProximityNotificationCoordinator({
      now: () => nowMs,
      readState: async () => stored,
      writeState: async (next) => {
        stored = next;
      },
    });

    // 1. In-flight fetchSpots interrupted by foreground markSpotsNotifiedExternally
    const notifyPromise = coordinator.tryNotify({
      radiusMeters: 300,
      cooldownHours: 24,
      fetchSpots: async () => {
        await coordinator.markSpotsNotifiedExternally(['spot_race'], 24, {
          nowMs,
          updateGlobalTs: false,
        });
        return [makeMockSpot('spot_race', 100)];
      },
      sendNotification: async () => {
        sentCalls += 1;
      },
    });
    const raceOutcome = await notifyPromise;
    assert.equal(raceOutcome.sent, false);
    assert.equal(sentCalls, 0);
    assert.equal(stored.lastGlobalTsMs, 0);

    // 2. sendNotification failure must not consume cooldown, allowing immediate retry
    let shouldFail = true;
    await assert.rejects(
      coordinator.tryNotify({
        radiusMeters: 300,
        cooldownHours: 24,
        fetchSpots: async () => [makeMockSpot('spot_retry', 100)],
        sendNotification: async () => {
          if (shouldFail) throw new Error('OS scheduling failed');
          sentCalls += 1;
        },
      }),
    );
    assert.equal(stored.lastGlobalTsMs, 0);

    shouldFail = false;
    const retryOutcome = await coordinator.tryNotify({
      radiusMeters: 300,
      cooldownHours: 24,
      fetchSpots: async () => [makeMockSpot('spot_retry', 100)],
      sendNotification: async () => {
        sentCalls += 1;
      },
    });
    assert.equal(retryOutcome.sent, true);
    assert.equal(sentCalls, 1);
  });
});

describe('Image compression helpers (#22), memo helpers (#27), and OG sanitization (#23)', () => {
  it('computes resized dimensions without upscaling and estimates base64 byte lengths accurately', () => {
    assert.deepEqual(computeResizedDimensions(4000, 3000, 960), {
      width: 960,
      height: 720,
    });
    assert.deepEqual(computeResizedDimensions(1500, 3000, 960), {
      width: 480,
      height: 960,
    });
    assert.deepEqual(computeResizedDimensions(640, 480, 960), {
      width: 640,
      height: 480,
    });

    assert.equal(estimateBase64ByteLength('data:image/jpeg;base64,SGVsbG8='), 5);
    assert.equal(estimateBase64ByteLength('AQIDBA=='), 4);
    assert.ok(ALBUM_PHOTO_COMPRESSION_STEPS.length >= 3);
    assert.ok(ALBUM_PHOTO_COMPRESSION_STEPS[0]!.maxDim <= 960);

    assert.equal(hasSavedPrivateMemo(undefined), false);
    assert.equal(hasSavedPrivateMemo('   '), false);
    assert.equal(hasSavedPrivateMemo('天気よかった！'), true);

    assert.equal(canSubmitPrivateMemo('', undefined), false);
    assert.equal(canSubmitPrivateMemo('   ', '   '), false);
    assert.equal(canSubmitPrivateMemo('同じメモ', ' 同じメモ '), false);
    assert.equal(canSubmitPrivateMemo('新しいメモ', undefined), true);
    assert.equal(canSubmitPrivateMemo('更新メモ', '元のメモ'), true);
    assert.equal(canSubmitPrivateMemo('', '元のメモ'), true);

    assert.equal(
      sanitizeOgText('西武学園文理\n西武文理大学\t\u0007', 20),
      '西武学園文理 西武文理大学',
    );
    assert.equal(
      sanitizeOgText('あいうえおかきくけこさしすせそ', 10),
      'あいうえおかきくけ…',
    );
  });
});
