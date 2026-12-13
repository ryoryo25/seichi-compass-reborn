import { renderSpotOgImage } from '@/lib/spot-og-image';

export const runtime = 'nodejs';
export const revalidate = 3600;
export const alt = '聖地コンパス Reborn — 聖地スポットカード';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

interface SpotOgImageProps {
  params: Promise<{ id: string }>;
}

export default async function OpenGraphImage({ params }: SpotOgImageProps) {
  const { id } = await params;
  return renderSpotOgImage(id);
}
