import {
  ALBUM_COPY,
  formatDistance,
  MEDIA_CATEGORY_META,
  type MaskedSpotSummary,
  type Spot,
  type SpotComment,
  type SpotReportReason,
  type VisitRecord,
} from '@seichi/shared';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import * as Linking from 'expo-linking';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { mobileApi } from '@/api/client.ts';
import { useApp } from '@/context/AppContext.tsx';

interface SpotDetailContentProps {
  spot: Spot;
  visitRecord?: VisitRecord;
  initialComments: SpotComment[];
  nearbyUnvisitedSpots?: MaskedSpotSummary[];
  onVisitUpdated: (visit: VisitRecord) => void;
}

async function compressMobileImageToDataUrl(
  uri: string,
): Promise<{ dataUrl: string; outWidth: number; outHeight: number }> {
  const resizeToMax = async (maxDim: number, compress: number) => {
    const initialCtx = ImageManipulator.manipulate(uri, {
      maxWidth: maxDim,
      maxHeight: maxDim,
    });
    let decodedRef: Awaited<ReturnType<typeof initialCtx.renderAsync>> | null =
      null;
    try {
      decodedRef = await initialCtx.renderAsync();
      const { width: actualW, height: actualH } = decodedRef;
      if (actualW > maxDim || actualH > maxDim) {
        const resizeCtx = ImageManipulator.manipulate(decodedRef);
        let resizedRef: Awaited<
          ReturnType<typeof resizeCtx.renderAsync>
        > | null = null;
        try {
          resizeCtx.resize(
            actualW >= actualH ? { width: maxDim } : { height: maxDim },
          );
          resizedRef = await resizeCtx.renderAsync();
          return await resizedRef.saveAsync({
            format: SaveFormat.JPEG,
            compress,
            base64: true,
          });
        } finally {
          resizedRef?.release();
          resizeCtx.release();
        }
      }
      return await decodedRef.saveAsync({
        format: SaveFormat.JPEG,
        compress,
        base64: true,
      });
    } finally {
      decodedRef?.release();
      initialCtx.release();
    }
  };

  let saved = await resizeToMax(1200, 0.72);
  if (saved.base64 && saved.base64.length > 3_600_000) {
    saved = await resizeToMax(800, 0.58);
  }
  if (!saved.base64 || saved.base64.length > 4_400_000) {
    throw new Error('画像サイズが大きすぎるため圧縮できませんでした');
  }
  return {
    dataUrl: `data:image/jpeg;base64,${saved.base64}`,
    outWidth: saved.width,
    outHeight: saved.height,
  };
}

export function SpotDetailContent({
  spot,
  visitRecord,
  initialComments,
  nearbyUnvisitedSpots = [],
  onVisitUpdated,
}: SpotDetailContentProps) {
  const router = useRouter();
  const { settings, reloadSession } = useApp();

  const [comments, setComments] = useState<SpotComment[]>(initialComments);
  const [privateMemo, setPrivateMemo] = useState(visitRecord?.privateMemo ?? '');
  const [privatePhotoSource, setPrivatePhotoSource] = useState<{
    uri: string;
    headers?: Record<string, string>;
  } | null>(null);
  const [photoAspectRatio, setPhotoAspectRatio] = useState<number>(4 / 3);
  const [photoLightboxOpen, setPhotoLightboxOpen] = useState(false);

  const [commentText, setCommentText] = useState('');
  const [commentPublic, setCommentPublic] = useState(
    settings.defaultPublicComment,
  );

  const [uploadingSource, setUploadingSource] = useState<
    'camera' | 'library' | null
  >(null);
  const [savingMemo, setSavingMemo] = useState(false);
  const [postingComment, setPostingComment] = useState(false);

  useEffect(() => {
    setComments(initialComments);
  }, [initialComments]);

  useEffect(() => {
    setPrivateMemo(visitRecord?.privateMemo ?? '');
  }, [visitRecord?.privateMemo]);

  useEffect(() => {
    if (!visitRecord?.hasPrivatePhoto) {
      setPrivatePhotoSource(null);
      return;
    }
    const cacheBust = visitRecord.privatePhotoVersion ?? visitRecord.visitedAt;
    void mobileApi
      .getPrivatePhotoImageSource(spot.id, cacheBust)
      .then(setPrivatePhotoSource);
  }, [
    visitRecord?.hasPrivatePhoto,
    visitRecord?.privatePhotoVersion,
    visitRecord?.visitedAt,
    spot.id,
  ]);

  const handlePickOrTakePhoto = async (useCamera: boolean) => {
    const perm = useCamera
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('権限が必要です', '写真へのアクセスを許可してください');
      return;
    }

    const result = useCamera
      ? await ImagePicker.launchCameraAsync({
          mediaTypes: ['images'],
          quality: 0.9,
          allowsEditing: false,
        })
      : await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ['images'],
          quality: 0.9,
          allowsEditing: false,
        });

    const asset = result.assets?.[0];
    if (result.canceled || !asset?.uri) return;

    setUploadingSource(useCamera ? 'camera' : 'library');
    try {
      const compressed = await compressMobileImageToDataUrl(asset.uri);
      if (compressed.outWidth > 0 && compressed.outHeight > 0) {
        setPhotoAspectRatio(compressed.outWidth / compressed.outHeight);
      }

      const saved = await mobileApi.uploadVisitPhoto(spot.id, compressed.dataUrl);
      onVisitUpdated(saved.visit);
      const src = await mobileApi.getPrivatePhotoImageSource(
        spot.id,
        saved.visit.privatePhotoVersion ?? String(Date.now()),
      );
      setPrivatePhotoSource(src);
      await reloadSession();
      Alert.alert('保存完了', ALBUM_COPY.photoSaved);
    } catch (err) {
      Alert.alert(
        'アップロード失敗',
        err instanceof Error ? err.message : '保存できませんでした',
      );
    } finally {
      setUploadingSource(null);
    }
  };

  const handleSaveMemo = async () => {
    setSavingMemo(true);
    try {
      const saved = await mobileApi.saveVisitMemo(spot.id, privateMemo);
      onVisitUpdated(saved.visit);
      await reloadSession();
      Alert.alert('保存完了', ALBUM_COPY.memoSaved);
    } catch (err) {
      Alert.alert(
        '保存失敗',
        err instanceof Error ? err.message : 'メモ保存に失敗しました',
      );
    } finally {
      setSavingMemo(false);
    }
  };

  const handlePostComment = async () => {
    if (!commentText.trim()) return;
    setPostingComment(true);
    try {
      const res = await mobileApi.addComment(spot.id, {
        authorName: settings.nickname,
        content: commentText.trim(),
        isPublic: commentPublic,
      });
      setComments((prev) => [res.comment, ...prev]);
      setCommentText('');
    } catch (err) {
      Alert.alert(
        '投稿エラー',
        err instanceof Error ? err.message : '投稿できませんでした',
      );
    } finally {
      setPostingComment(false);
    }
  };

  const handleShareX = () => {
    const shareBaseUrl =
      process.env.EXPO_PUBLIC_WEB_ORIGIN ??
      'https://seichi-compass-reborn.vercel.app';
    const text =
      visitRecord?.status === 'visited'
        ? `聖地コンパスで日向坂46の聖地（${spot.prefecture}）を${
            visitRecord.selfDiscovered ? 'コンパス自力発見' : '訪問達成'
          }しました！🧭✨ #聖地コンパス #日向坂46`
        : `日向坂46の聖地（${spot.prefecture}）をチェックしました！🧭 #聖地コンパス #日向坂46`;
    const shareUrl = `${shareBaseUrl}/spots/${encodeURIComponent(spot.id)}`;
    const intentUrl = `https://x.com/intent/tweet?text=${encodeURIComponent(
      text,
    )}&url=${encodeURIComponent(shareUrl)}`;
    void Linking.openURL(intentUrl);
  };

  const handleOpenGoogleMaps = () => {
    const url = `https://www.google.com/maps/search/?api=1&query=${spot.lat},${spot.lng}`;
    void Linking.openURL(url);
  };

  const handleReport = (reason: SpotReportReason) => {
    void mobileApi
      .reportSpot(spot.id, { reason })
      .then(() =>
        Alert.alert(
          '通報を受け付けました',
          '管理者が位置・内容を確認いたします。',
        ),
      )
      .catch(() => Alert.alert('エラー', '通報の送信に失敗しました'));
  };

  const isUploading = uploadingSource !== null;

  return (
    <View style={styles.wrapper}>
      {/* 登場エピソード */}
      <View style={styles.section}>
        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionTitle}>
            🎬 登場エピソード（全{spot.episodes.length}シーン）
          </Text>
        </View>

        {spot.episodes.map((ep) => (
          <View key={ep.id} style={styles.episodeBox}>
            <View style={styles.epBadgeRow}>
              <Text
                style={[
                  styles.epMediaBadge,
                  { color: MEDIA_CATEGORY_META[ep.mediaCategory].color },
                ]}
              >
                ● {MEDIA_CATEGORY_META[ep.mediaCategory].label}
              </Text>
            </View>
            <Text style={styles.epDesc}>{ep.description}</Text>
            {ep.members.length > 0 && (
              <Text style={styles.epMembers}>
                参加メンバー: {ep.members.join('・')}
              </Text>
            )}
            {ep.referenceUrl ? (
              <Pressable
                style={styles.linkBtn}
                onPress={() => void Linking.openURL(ep.referenceUrl!)}
              >
                <Text style={styles.linkBtnText}>
                  🔗 公式動画・元記事を開く
                  {ep.videoStartSec
                    ? `（${Math.floor(ep.videoStartSec / 60)}分${ep.videoStartSec % 60}秒〜）`
                    : ''}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ))}

        <View style={styles.shareRow}>
          <Pressable style={styles.xShareBtn} onPress={handleShareX}>
            <Text style={styles.xShareText}>𝕏 ネタバレ防止シェア</Text>
          </Pressable>
          <Pressable style={styles.gmapBtn} onPress={handleOpenGoogleMaps}>
            <Text style={styles.gmapBtnText}>🗺️ Googleマップ</Text>
          </Pressable>
        </View>
      </View>

      {/* 近くに別の未訪問の聖地があります（#19: 対象スポット基準） */}
      {nearbyUnvisitedSpots.length > 0 && (
        <View style={styles.nearbySection}>
          <Text style={styles.nearbyTitle}>
            🧭 近くに別の未訪問の聖地があります（{nearbyUnvisitedSpots.length}件）
          </Text>
          {nearbyUnvisitedSpots.map((near) => (
            <Pressable
              key={near.id}
              style={styles.nearbyCard}
              onPress={() =>
                router.push(`/compass/${encodeURIComponent(near.id)}`)
              }
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.nearbySpotName} numberOfLines={1}>
                  {near.displayTitle}
                </Text>
                <Text style={styles.nearbySpotSub}>
                  {near.prefecture}・タップでコンパスを起動
                </Text>
              </View>
              <Text style={styles.nearbyDist}>
                {formatDistance(near.distanceMeters)} →
              </Text>
            </Pressable>
          ))}
        </View>
      )}

      {/* 巡礼アルバム（#4, #11, #12, #14, #15） */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>📷 {ALBUM_COPY.title}</Text>
        <Text style={styles.albumNotice}>{ALBUM_COPY.notice}</Text>

        {privatePhotoSource && (
          <Pressable
            onPress={() => setPhotoLightboxOpen(true)}
            style={styles.photoPreviewWrap}
          >
            <Image
              source={privatePhotoSource}
              style={[
                styles.privatePhotoPreview,
                { aspectRatio: photoAspectRatio },
              ]}
              resizeMode="contain"
              onLoad={(e) => {
                const { width, height } = e.nativeEvent.source;
                if (width > 0 && height > 0) {
                  setPhotoAspectRatio(width / height);
                }
              }}
            />
            <Text style={styles.photoTapHint}>タップで拡大表示</Text>
          </Pressable>
        )}

        <View style={styles.photoBtnRow}>
          <Pressable
            style={[styles.photoBtn, isUploading && styles.btnDisabled]}
            onPress={() => void handlePickOrTakePhoto(true)}
            disabled={isUploading}
          >
            {uploadingSource === 'camera' ? (
              <View style={styles.btnInnerRow}>
                <ActivityIndicator size="small" color="#0369a1" />
                <Text style={styles.photoBtnText}>アップロード中...</Text>
              </View>
            ) : (
              <Text style={styles.photoBtnText}>📷 カメラで撮影</Text>
            )}
          </Pressable>
          <Pressable
            style={[styles.photoBtn, isUploading && styles.btnDisabled]}
            onPress={() => void handlePickOrTakePhoto(false)}
            disabled={isUploading}
          >
            {uploadingSource === 'library' ? (
              <View style={styles.btnInnerRow}>
                <ActivityIndicator size="small" color="#0369a1" />
                <Text style={styles.photoBtnText}>アップロード中...</Text>
              </View>
            ) : (
              <Text style={styles.photoBtnText}>🖼️ 写真を選ぶ</Text>
            )}
          </Pressable>
        </View>

        <TextInput
          style={[styles.input, { minHeight: 74, textAlignVertical: 'top' }]}
          multiline
          placeholder="自分だけの巡礼メモ（当時の天気や感想など）"
          placeholderTextColor="#94a3b8"
          value={privateMemo}
          onChangeText={setPrivateMemo}
        />
        <Pressable
          style={[styles.saveMemoBtn, savingMemo && styles.btnDisabledSolid]}
          onPress={() => void handleSaveMemo()}
          disabled={savingMemo}
        >
          {savingMemo ? (
            <View style={styles.btnInnerRow}>
              <ActivityIndicator size="small" color="#ffffff" />
              <Text style={styles.saveMemoText}>保存中...</Text>
            </View>
          ) : (
            <Text style={styles.saveMemoText}>非公開メモを保存</Text>
          )}
        </Pressable>
      </View>

      {/* 聖地ノート（テキストのみ公開/非公開切替コメント） */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>
          💬 巡礼者ひとことノート（テキストのみ）
        </Text>
        <TextInput
          style={[styles.input, { minHeight: 60, textAlignVertical: 'top' }]}
          multiline
          placeholder="現地の雰囲気や感想をひとこと..."
          placeholderTextColor="#94a3b8"
          value={commentText}
          onChangeText={setCommentText}
        />
        <View style={styles.commentFooter}>
          <View style={styles.publicToggle}>
            <Switch value={commentPublic} onValueChange={setCommentPublic} />
            <Text style={styles.publicToggleText}>
              {commentPublic ? '他の到着者にも公開' : '自分のみ表示'}
            </Text>
          </View>
          <Pressable
            style={[
              styles.postCommentBtn,
              (postingComment || !commentText.trim()) && styles.btnDisabledSolid,
            ]}
            onPress={() => void handlePostComment()}
            disabled={postingComment || !commentText.trim()}
          >
            {postingComment ? (
              <View style={styles.btnInnerRow}>
                <ActivityIndicator size="small" color="#ffffff" />
                <Text style={styles.postCommentText}>投稿中...</Text>
              </View>
            ) : (
              <Text style={styles.postCommentText}>投稿</Text>
            )}
          </Pressable>
        </View>

        {comments.map((c) => (
          <View key={c.id} style={styles.commentItem}>
            <Text style={styles.commentAuthor}>
              {c.authorName} {!c.isPublic ? '🔒' : ''}
            </Text>
            <Text style={styles.commentBody}>{c.content}</Text>
          </View>
        ))}
      </View>

      {/* 通報・修正提案 */}
      <View style={styles.reportRow}>
        <Pressable
          onPress={() =>
            Alert.alert('スポットの修正・通報', '理由を選択してください', [
              {
                text: 'ピンの位置がずれている',
                onPress: () => handleReport('wrong_location'),
              },
              {
                text: '閉店・立ち入り不可',
                onPress: () => handleReport('closed_or_changed'),
              },
              {
                text: '重複スポットがある',
                onPress: () => handleReport('duplicate'),
              },
              { text: 'キャンセル', style: 'cancel' },
            ])
          }
        >
          <Text style={styles.reportLink}>
            🚩 ピン位置ずれ・閉店などを管理者に知らせる
          </Text>
        </Pressable>
      </View>

      {/* 写真フルスクリーン拡大モーダル（#14） */}
      <Modal
        visible={photoLightboxOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setPhotoLightboxOpen(false)}
      >
        <View style={styles.lightboxBackdrop}>
          <Pressable
            style={styles.lightboxCloseBtn}
            onPress={() => setPhotoLightboxOpen(false)}
          >
            <Text style={styles.lightboxCloseText}>✕ 閉じる</Text>
          </Pressable>
          {privatePhotoSource && (
            <Image
              source={privatePhotoSource}
              style={styles.lightboxImage}
              resizeMode="contain"
            />
          )}
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { gap: 14 },
  section: {
    backgroundColor: '#ffffff',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    gap: 10,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0c4a6e',
    flexShrink: 1,
  },
  episodeBox: {
    backgroundColor: '#f8fafc',
    borderRadius: 10,
    padding: 12,
    gap: 5,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  epBadgeRow: { flexDirection: 'row', alignItems: 'center' },
  epMediaBadge: { fontSize: 12, fontWeight: '800' },
  epDesc: { fontSize: 13, color: '#1e293b', lineHeight: 19 },
  epMembers: { fontSize: 12, color: '#0369a1', fontWeight: '600' },
  linkBtn: {
    marginTop: 4,
    backgroundColor: '#e0f2fe',
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 8,
    alignSelf: 'flex-start',
  },
  linkBtnText: { fontSize: 12, fontWeight: '700', color: '#0284c7' },
  shareRow: { flexDirection: 'row', gap: 8, marginTop: 2 },
  xShareBtn: {
    flex: 1,
    backgroundColor: '#0f172a',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  xShareText: { color: '#ffffff', fontSize: 12, fontWeight: '700' },
  gmapBtn: {
    backgroundColor: '#f1f5f9',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  gmapBtnText: { color: '#334155', fontSize: 12, fontWeight: '700' },
  nearbySection: {
    backgroundColor: '#eef2ff',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#c7d2fe',
    gap: 8,
  },
  nearbyTitle: { fontSize: 13, fontWeight: '800', color: '#312e81' },
  nearbyCard: {
    backgroundColor: '#ffffff',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#c7d2fe',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  nearbySpotName: { fontSize: 13, fontWeight: '800', color: '#0f172a' },
  nearbySpotSub: { fontSize: 11, color: '#64748b', marginTop: 2 },
  nearbyDist: { fontSize: 12, fontWeight: '800', color: '#4338ca' },
  albumNotice: { fontSize: 11, color: '#64748b', lineHeight: 16 },
  photoPreviewWrap: {
    backgroundColor: '#f8fafc',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    overflow: 'hidden',
    alignItems: 'center',
    width: '100%',
  },
  privatePhotoPreview: {
    width: '100%',
    maxHeight: 420,
  },
  photoTapHint: {
    fontSize: 10,
    color: '#64748b',
    paddingVertical: 4,
    fontWeight: '600',
  },
  photoBtnRow: { flexDirection: 'row', gap: 8 },
  photoBtn: {
    flex: 1,
    backgroundColor: '#e0f2fe',
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoBtnText: { fontSize: 12, fontWeight: '700', color: '#0369a1' },
  btnInnerRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  btnDisabled: { opacity: 0.6 },
  btnDisabledSolid: { opacity: 0.6 },
  input: {
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
    color: '#0f172a',
  },
  saveMemoBtn: {
    backgroundColor: '#0284c7',
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  saveMemoText: { color: '#ffffff', fontSize: 13, fontWeight: '700' },
  commentFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  publicToggle: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  publicToggleText: { fontSize: 12, color: '#475569' },
  postCommentBtn: {
    backgroundColor: '#0284c7',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
  },
  postCommentText: { color: '#ffffff', fontSize: 12, fontWeight: '700' },
  commentItem: {
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
    paddingTop: 8,
  },
  commentAuthor: { fontSize: 11, fontWeight: '700', color: '#0369a1' },
  commentBody: { fontSize: 13, color: '#1e293b', marginTop: 2 },
  reportRow: { alignItems: 'center', paddingVertical: 8 },
  reportLink: {
    fontSize: 12,
    color: '#64748b',
    textDecorationLine: 'underline',
  },
  lightboxBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.94)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  lightboxCloseBtn: {
    position: 'absolute',
    top: 52,
    right: 20,
    zIndex: 10,
    backgroundColor: 'rgba(255,255,255,0.2)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
  },
  lightboxCloseText: { color: '#ffffff', fontSize: 13, fontWeight: '800' },
  lightboxImage: { width: '100%', height: '80%' },
});
