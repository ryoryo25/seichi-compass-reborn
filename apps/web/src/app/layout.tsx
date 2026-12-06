import type { Metadata, Viewport } from 'next';
import './globals.css';

const siteTitle = '聖地コンパス Reborn 〜日向坂46 聖地・ロケ地巡りを楽しく〜';
const siteDescription =
  '虫食いヒントとコンパスを使って宝探し感覚で巡る、日向坂46の聖地巡礼プラットフォーム（プロトタイプ）';

function getMetadataBase(): URL {
  const candidates = [
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : undefined,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
    'http://localhost:3000',
  ];

  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      return new URL(candidate);
    } catch {
      // ignore invalid URL candidate
    }
  }
  return new URL('http://localhost:3000');
}

export const metadata: Metadata = {
  metadataBase: getMetadataBase(),
  title: siteTitle,
  description: siteDescription,
  openGraph: {
    type: 'website',
    locale: 'ja_JP',
    siteName: '聖地コンパス Reborn',
    title: siteTitle,
    description: siteDescription,
    url: '/',
  },
  twitter: {
    card: 'summary_large_image',
    title: siteTitle,
    description: siteDescription,
  },
};

export const viewport: Viewport = {
  themeColor: '#5bc0eb',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ja">
      <body className="min-h-screen antialiased pb-20 sm:pb-10">{children}</body>
    </html>
  );
}
