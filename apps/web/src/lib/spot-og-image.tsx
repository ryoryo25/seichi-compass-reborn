import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { resolveRepository } from '@seichi/db';
import {
  MEDIA_CATEGORY_META,
  type MediaCategory,
  maskSpotTitle,
  sanitizeOgText,
} from '@seichi/shared';
import { unstable_noStore as noStore } from 'next/cache';
import { ImageResponse } from 'next/og';

export const SPOT_OG_SIZE = { width: 1200, height: 630 } as const;

const BRAND_EDITION = '日向坂46 Edition';
const BRAND_TITLE = '聖地コンパス Reborn';
const HINT_SUBTITLE = 'ネタバレ防止・虫食いヒント';
const CTA_TEXT = 'コンパスと虫食いヒントだけを頼りに現地で発見しよう！';
const CARDINAL_LABELS = ['N', 'S', 'W', 'E'] as const;
const MAX_OG_CATEGORIES = 3;
const MAX_OG_MEMBERS = 3;
const MAX_FONT_CACHE_ENTRIES = 64;

const fontCache = new Map<string, ArrayBuffer>();
let cachedStaticFallbackPng: Uint8Array | null | undefined;

async function readStaticFallbackOgPng(): Promise<Uint8Array | null> {
  if (cachedStaticFallbackPng !== undefined) {
    return cachedStaticFallbackPng;
  }
  const candidates = [
    path.join(process.cwd(), 'src/app/opengraph-image.png'),
    path.join(process.cwd(), 'apps/web/src/app/opengraph-image.png'),
  ];
  for (const filePath of candidates) {
    try {
      const buf = await readFile(filePath);
      cachedStaticFallbackPng = new Uint8Array(buf);
      return cachedStaticFallbackPng;
    } catch {
      // Try next candidate path
    }
  }
  cachedStaticFallbackPng = null;
  return null;
}

function isSatoriSupportedFontBuffer(buf: ArrayBuffer): boolean {
  if (buf.byteLength < 12) return false;
  const bytes = new Uint8Array(buf, 0, 4);
  const tag = String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!);
  // TrueType (00 01 00 00 / "true"), OpenType ("OTTO"), WOFF1 ("wOFF") — reject "wOF2" or HTML
  if (tag === 'OTTO' || tag === 'wOFF' || tag === 'true') return true;
  return (
    bytes[0] === 0x00 &&
    bytes[1] === 0x01 &&
    bytes[2] === 0x00 &&
    bytes[3] === 0x00
  );
}

async function loadJapaneseFont(text: string): Promise<ArrayBuffer | null> {
  const uniqueChars = Array.from(new Set(Array.from(text))).sort().join('');
  if (!uniqueChars) return null;

  const cached = fontCache.get(uniqueChars);
  if (cached) return cached;

  try {
    const cssUrl = `https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@700&text=${encodeURIComponent(
      uniqueChars,
    )}`;
    const cssRes = await fetch(cssUrl, {
      headers: {
        // Request TTF/OTF font format compatible with Satori (avoid woff2)
        'User-Agent':
          'Mozilla/5.0 (Macintosh; U; Intel Mac OS X 10_6_8; de-at) AppleWebKit/533.21.1 (KHTML, like Gecko) Version/5.0.5 Safari/533.21.1',
      },
      signal: AbortSignal.timeout(3000),
    });
    if (!cssRes.ok) return null;
    const css = await cssRes.text();
    const match = css.match(
      /src:\s*url\((https:\/\/[^)]+)\)\s*format\(['"]?(?:truetype|opentype|woff)['"]?\)/i,
    );
    if (!match?.[1]) return null;
    const fontRes = await fetch(match[1], {
      signal: AbortSignal.timeout(3000),
    });
    if (!fontRes.ok) return null;
    const data = await fontRes.arrayBuffer();
    if (!isSatoriSupportedFontBuffer(data)) return null;
    if (fontCache.size >= MAX_FONT_CACHE_ENTRIES) {
      const oldestKey = fontCache.keys().next().value;
      if (oldestKey !== undefined) fontCache.delete(oldestKey);
    }
    fontCache.set(uniqueChars, data);
    return data;
  } catch {
    return null;
  }
}

function getTitleFontSize(title: string): number {
  const len = Array.from(title).length;
  if (len <= 12) return 54;
  if (len <= 18) return 44;
  if (len <= 24) return 38;
  return 32;
}

function BrandCompassBadge() {
  return (
    <div
      style={{
        display: 'flex',
        width: 300,
        height: 300,
        alignItems: 'center',
        justifyContent: 'center',
        position: 'relative',
      }}
    >
      {/* 外周コンパスリング */}
      <div
        style={{
          display: 'flex',
          position: 'absolute',
          width: 292,
          height: 292,
          borderRadius: 999,
          border: '2px solid #bae6fd',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <div
          style={{
            display: 'flex',
            position: 'absolute',
            top: 8,
            left: 136,
            color: '#ef4444',
            fontSize: 16,
            fontWeight: 700,
          }}
        >
          {CARDINAL_LABELS[0]}
        </div>
        <div
          style={{
            display: 'flex',
            position: 'absolute',
            bottom: 8,
            left: 137,
            color: '#0284c7',
            fontSize: 16,
            fontWeight: 700,
          }}
        >
          {CARDINAL_LABELS[1]}
        </div>
        <div
          style={{
            display: 'flex',
            position: 'absolute',
            left: 12,
            top: 134,
            color: '#0284c7',
            fontSize: 16,
            fontWeight: 700,
          }}
        >
          {CARDINAL_LABELS[2]}
        </div>
        <div
          style={{
            display: 'flex',
            position: 'absolute',
            right: 12,
            top: 134,
            color: '#0284c7',
            fontSize: 16,
            fontWeight: 700,
          }}
        >
          {CARDINAL_LABELS[3]}
        </div>
      </div>

      {/* 空色アプリアイコン風カード（角丸コンパス針＋ハート） */}
      <div
        style={{
          display: 'flex',
          width: 204,
          height: 204,
          borderRadius: 46,
          backgroundColor: '#5bbee4',
          alignItems: 'center',
          justifyContent: 'center',
          border: '5px solid #ffffff',
          boxShadow: '0 16px 36px rgba(2, 132, 199, 0.25)',
        }}
      >
        <svg width="164" height="164" viewBox="0 0 100 100">
          {/* 赤いハート（右上・アプリアイコン準拠の丸み） */}
          <path
            d="M71 21 C65 21, 61 25, 59 29 C57 25, 53 21, 47 21 C40 21, 35 27, 35 34 C35 45, 51 54, 57 58 C58.2 58.8, 59.8 58.8, 61 58 C67 54, 83 45, 83 34 C83 27, 78 21, 71 21 Z"
            fill="#ff0000"
            transform="translate(15,-8) scale(0.84)"
          />
          {/* コンパス針・北側（赤・丸み先端） */}
          <path
            d="M52 44 C55 42, 58 45, 56 48 L45 73 L24 54 Z"
            fill="#ff0000"
            stroke="#ff0000"
            strokeWidth="3.5"
            strokeLinejoin="round"
          />
          {/* コンパス針・南側（シルバー・丸み先端） */}
          <path
            d="M14 86 C11 88, 9 85, 11 82 L24 54 L45 73 Z"
            fill="#e3dbdb"
            stroke="#e3dbdb"
            strokeWidth="3.5"
            strokeLinejoin="round"
          />
          {/* 中央ピボット穴 */}
          <circle cx="34" cy="64" r="7.5" fill="#5bbee4" />
        </svg>
      </div>
    </div>
  );
}

async function createStaticFallbackResponse(cacheControl: string): Promise<Response> {
  const staticPng = await readStaticFallbackOgPng();
  if (staticPng) {
    return new Response(Buffer.from(staticPng), {
      status: 200,
      headers: {
        'Content-Type': 'image/png',
        'Cache-Control': cacheControl,
      },
    });
  }

  // 万一静的 PNG も読めない場合の英語・記号フォールバック（日本語豆腐を防ぐ）
  return new ImageResponse(
    (
      <div
        style={{
          display: 'flex',
          width: '100%',
          height: '100%',
          background: 'linear-gradient(135deg, #62c5ec 0%, #0284c7 100%)',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 48,
        }}
      >
        <div
          style={{
            display: 'flex',
            width: '100%',
            height: '100%',
            backgroundColor: '#ffffff',
            borderRadius: 36,
            padding: 56,
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 16,
              width: 680,
            }}
          >
            <div style={{ display: 'flex', fontSize: 28, fontWeight: 700, color: '#0284c7' }}>
              Hinatazaka46 Edition
            </div>
            <div style={{ display: 'flex', fontSize: 56, fontWeight: 700, color: '#0f172a' }}>
              Seichi Compass Reborn
            </div>
            <div style={{ display: 'flex', fontSize: 24, color: '#475569' }}>
              Explore pilgrimage spots with compass &amp; masked hints
            </div>
          </div>
          <BrandCompassBadge />
        </div>
      </div>
    ),
    {
      ...SPOT_OG_SIZE,
      headers: {
        'Cache-Control': cacheControl,
      },
    },
  );
}

export async function renderSpotOgImage(id: string): Promise<Response> {
  const repo = resolveRepository(process.env.DATABASE_URL);
  const spot = await repo.getSpotById(id).catch(() => null);

  if (!spot) {
    return createStaticFallbackResponse('public, max-age=300');
  }

  // ネタバレ防止：必ず虫食いタイトルのみを使用し、制御文字除去・最大30文字へ制限
  const displayTitle = sanitizeOgText(
    maskSpotTitle(spot.id, spot.title, 'normal'),
    30,
  );
  const categories = Array.from(
    new Set(spot.episodes.map((e) => e.mediaCategory)),
  ).slice(0, MAX_OG_CATEGORIES) as MediaCategory[];
  const allMembers = Array.from(
    new Set(spot.episodes.flatMap((e) => e.members)),
  );
  const visibleMembers = allMembers.slice(0, MAX_OG_MEMBERS);
  const extraMemberCount = Math.max(0, allMembers.length - visibleMembers.length);

  const categoryLabels = categories.map(
    (c) => `#${MEDIA_CATEGORY_META[c].shortLabel}`,
  );
  const memberLabels = visibleMembers.map((m) =>
    sanitizeOgText(`#${m}`, 14),
  );
  const extraLabel = extraMemberCount > 0 ? `+${extraMemberCount}名` : '';
  const sceneLabel =
    spot.episodes.length > 1 ? `${spot.episodes.length}シーン収録` : '';
  const areaLabel = sanitizeOgText(
    `${spot.prefecture} ・ 到着判定 ${spot.arrivalRadiusMeters}m圏内`,
    36,
  );

  const allText = [
    BRAND_EDITION,
    BRAND_TITLE,
    HINT_SUBTITLE,
    CTA_TEXT,
    ...CARDINAL_LABELS,
    areaLabel,
    sceneLabel,
    displayTitle,
    ...categoryLabels,
    ...memberLabels,
    extraLabel,
  ].join('');

  const fontData = await loadJapaneseFont(allText);
  if (!fontData) {
    // フォント取得失敗時は Next.js IncrementalCache およびブラウザ/CDN にキャッシュさせない
    noStore();
    return createStaticFallbackResponse('no-store');
  }

  const titleFontSize = getTitleFontSize(displayTitle);

  return new ImageResponse(
    (
      <div
        style={{
          display: 'flex',
          width: '100%',
          height: '100%',
          background: 'linear-gradient(135deg, #62c5ec 0%, #0284c7 100%)',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 46,
          fontFamily: '"Noto Sans JP"',
        }}
      >
        <div
          style={{
            display: 'flex',
            width: '100%',
            height: '100%',
            backgroundColor: '#ffffff',
            borderRadius: 36,
            padding: '42px 52px',
            alignItems: 'center',
            justifyContent: 'space-between',
            boxShadow: '0 24px 60px rgba(15, 23, 42, 0.2)',
            overflow: 'hidden',
          }}
        >
          {/* 左側：スポット情報（ネタバレ防止虫食い） */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              width: 685,
              height: '100%',
              overflow: 'hidden',
            }}
          >
            {/* ブランドヘッダー */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div
                style={{
                  display: 'flex',
                  backgroundColor: '#e0f2fe',
                  color: '#0369a1',
                  padding: '6px 16px',
                  borderRadius: 999,
                  fontSize: 19,
                  fontWeight: 700,
                }}
              >
                {BRAND_EDITION}
              </div>
              <div
                style={{
                  display: 'flex',
                  color: '#0284c7',
                  fontSize: 22,
                  fontWeight: 700,
                }}
              >
                {BRAND_TITLE}
              </div>
            </div>

            {/* 都道府県＆到着判定 + 虫食いタイトル */}
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 12,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div
                  style={{
                    display: 'flex',
                    backgroundColor: '#f0f9ff',
                    border: '1.5px solid #bae6fd',
                    color: '#0369a1',
                    padding: '6px 16px',
                    borderRadius: 999,
                    fontSize: 20,
                    fontWeight: 700,
                  }}
                >
                  {areaLabel}
                </div>
                {sceneLabel ? (
                  <div
                    style={{
                      display: 'flex',
                      backgroundColor: '#eef2ff',
                      color: '#4338ca',
                      padding: '6px 14px',
                      borderRadius: 999,
                      fontSize: 18,
                      fontWeight: 700,
                    }}
                  >
                    {sceneLabel}
                  </div>
                ) : null}
              </div>

              <div
                style={{
                  display: 'flex',
                  fontSize: 18,
                  fontWeight: 700,
                  color: '#64748b',
                }}
              >
                {HINT_SUBTITLE}
              </div>

              <div
                style={{
                  display: 'flex',
                  fontSize: titleFontSize,
                  fontWeight: 700,
                  color: '#0f172a',
                  lineHeight: 1.25,
                  letterSpacing: 1,
                }}
              >
                {displayTitle}
              </div>
            </div>

            {/* 媒体・メンバーヒントタグ & CTA */}
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 14,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: 10,
                  alignItems: 'center',
                }}
              >
                {categories.map((cat, idx) => (
                  <div
                    key={cat}
                    style={{
                      display: 'flex',
                      backgroundColor: MEDIA_CATEGORY_META[cat].color,
                      color: '#ffffff',
                      padding: '6px 14px',
                      borderRadius: 999,
                      fontSize: 18,
                      fontWeight: 700,
                    }}
                  >
                    {categoryLabels[idx]}
                  </div>
                ))}
                {memberLabels.map((label, idx) => (
                  <div
                    key={visibleMembers[idx]}
                    style={{
                      display: 'flex',
                      backgroundColor: '#f0f9ff',
                      border: '1.5px solid #bae6fd',
                      color: '#0369a1',
                      padding: '6px 14px',
                      borderRadius: 999,
                      fontSize: 18,
                      fontWeight: 700,
                    }}
                  >
                    {label}
                  </div>
                ))}
                {extraLabel ? (
                  <div
                    style={{
                      display: 'flex',
                      color: '#64748b',
                      fontSize: 18,
                      fontWeight: 700,
                    }}
                  >
                    {extraLabel}
                  </div>
                ) : null}
              </div>

              <div
                style={{
                  display: 'flex',
                  fontSize: 20,
                  fontWeight: 700,
                  color: '#475569',
                }}
              >
                {CTA_TEXT}
              </div>
            </div>
          </div>

          {/* 右側：コンパスモチーフ */}
          <BrandCompassBadge />
        </div>
      </div>
    ),
    {
      ...SPOT_OG_SIZE,
      headers: {
        'Cache-Control':
          'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400',
      },
      fonts: [
        {
          name: 'Noto Sans JP',
          data: fontData,
          style: 'normal',
          weight: 700,
        },
      ],
    },
  );
}
