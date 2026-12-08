import {
  type ExplorerSettings,
  HINATAZAKA_MEMBERS,
  MASK_LEVEL_OPTIONS,
  maskSpotTitle,
  NOTIFICATION_COOLDOWN_OPTIONS,
  NOTIFICATION_MODE_OPTIONS,
  NOTIFICATION_RADIUS_OPTIONS,
  TAG_VISIBILITY_OPTIONS,
} from '@seichi/shared';
import { useEffect, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '@/context/AppContext.tsx';

export default function SettingsScreen() {
  const insets = useSafeAreaInsets();
  const {
    settings,
    geofenceStatusText,
    updateSettings,
    requestPermissionsAndSyncNotification,
  } = useApp();
  const [nicknameDraft, setNicknameDraft] = useState(settings.nickname);

  useEffect(() => {
    setNicknameDraft(settings.nickname);
  }, [settings.nickname]);

  const applySettingUpdate = async (
    next: ExplorerSettings,
    opts?: { promptNotificationPermissions?: boolean },
  ) => {
    try {
      await updateSettings(next);
      if (opts?.promptNotificationPermissions && next.notificationMode !== 'off') {
        await requestPermissionsAndSyncNotification(next);
      }
    } catch (err) {
      Alert.alert(
        '保存エラー',
        err instanceof Error ? err.message : '設定の保存に失敗しました',
      );
    }
  };

  const handleSaveNickname = async () => {
    const trimmed = nicknameDraft.trim();
    if (!trimmed) {
      Alert.alert('入力エラー', 'ニックネームを入力してください');
      return;
    }
    try {
      await updateSettings({ ...settings, nickname: trimmed });
      Alert.alert('保存完了', 'ニックネームを更新しました');
    } catch (err) {
      Alert.alert(
        '保存エラー',
        err instanceof Error ? err.message : 'ニックネームの更新に失敗しました',
      );
    }
  };

  const toggleNotifyMember = (name: string) => {
    const exists = settings.notificationMembers.includes(name);
    const nextMembers = exists
      ? settings.notificationMembers.filter((m) => m !== name)
      : [...settings.notificationMembers, name];
    void applySettingUpdate({ ...settings, notificationMembers: nextMembers });
  };

  const previewTitle = maskSpotTitle(
    'spot_demo_catstreet',
    'キャットストリート',
    settings.maskLevel,
  );

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      enabled={Platform.OS === 'android'}
      behavior="height"
      keyboardVerticalOffset={insets.top + 56}
    >
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
      >
        {/* ニックネーム設定 */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>👤 プロフィール設定</Text>
          <Text style={styles.label}>表示ニックネーム</Text>
          <View style={styles.nicknameRow}>
            <TextInput
              style={[styles.input, { flex: 1 }]}
              maxLength={30}
              value={nicknameDraft}
              onChangeText={setNicknameDraft}
              placeholder="おひさま探索者"
              placeholderTextColor="#94a3b8"
            />
            <Pressable
              style={styles.saveBtn}
              onPress={() => void handleSaveNickname()}
            >
              <Text style={styles.saveBtnText}>保存</Text>
            </Pressable>
          </View>

          <View style={styles.switchRow}>
            <Text style={styles.switchLabel}>公開プロフィールで訪問数のみ公開</Text>
            <Switch
              value={settings.publicProfileStats}
              onValueChange={(v) =>
                void applySettingUpdate({ ...settings, publicProfileStats: v })
              }
            />
          </View>
        </View>

        {/* 探索難易度カスタマイズ */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>🕵️ 探索難易度・ヒント表示設定</Text>

          <View style={styles.previewBox}>
            <Text style={styles.previewLabel}>
              虫食い表示プレビュー（例：キャットストリート）
            </Text>
            <Text style={styles.previewText}>{previewTitle}</Text>
          </View>

          <Text style={styles.label}>聖地タイトルの伏せ字レベル</Text>
          <View style={styles.chipWrap}>
            {MASK_LEVEL_OPTIONS.map((opt) => {
              const active = settings.maskLevel === opt.value;
              return (
                <Pressable
                  key={opt.value}
                  style={[styles.chip, active && styles.chipActive]}
                  onPress={() =>
                    void applySettingUpdate({ ...settings, maskLevel: opt.value })
                  }
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {opt.shortLabel}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={styles.label}>未発見時のタグヒント表示</Text>
          <View style={styles.chipWrap}>
            {TAG_VISIBILITY_OPTIONS.map((opt) => {
              const active = settings.tagVisibility === opt.value;
              return (
                <Pressable
                  key={opt.value}
                  style={[styles.chip, active && styles.chipActive]}
                  onPress={() =>
                    void applySettingUpdate({
                      ...settings,
                      tagVisibility: opt.value,
                    })
                  }
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {opt.shortLabel}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* バックグラウンド接近通知設定 */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>
            📡 接近通知設定（{geofenceStatusText}）
          </Text>

          <Text style={styles.label}>監視モード</Text>
          <View style={styles.chipWrap}>
            {NOTIFICATION_MODE_OPTIONS.map((opt) => {
              const active = settings.notificationMode === opt.value;
              return (
                <Pressable
                  key={opt.value}
                  style={[styles.chip, active && styles.chipActive]}
                  onPress={() =>
                    void applySettingUpdate(
                      { ...settings, notificationMode: opt.value },
                      {
                        promptNotificationPermissions:
                          opt.value !== 'off' &&
                          settings.notificationMode !== opt.value,
                      },
                    )
                  }
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={styles.label}>通知する距離</Text>
          <View style={styles.chipWrap}>
            {NOTIFICATION_RADIUS_OPTIONS.map((opt) => {
              const active = settings.notificationRadiusMeters === opt.value;
              return (
                <Pressable
                  key={opt.value}
                  style={[styles.chip, active && styles.chipActive]}
                  onPress={() =>
                    void applySettingUpdate({
                      ...settings,
                      notificationRadiusMeters: opt.value,
                    })
                  }
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={styles.label}>同一聖地の再通知防止</Text>
          <View style={styles.chipWrap}>
            {NOTIFICATION_COOLDOWN_OPTIONS.map((opt) => {
              const active = settings.notificationCooldownHours === opt.value;
              return (
                <Pressable
                  key={opt.value}
                  style={[styles.chip, active && styles.chipActive]}
                  onPress={() =>
                    void applySettingUpdate({
                      ...settings,
                      notificationCooldownHours: opt.value,
                    })
                  }
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={styles.label}>
            通知対象の推しメン絞り込み（未選択時は全メンバー対象）
          </Text>
          <View style={styles.chipWrap}>
            {HINATAZAKA_MEMBERS.map((m) => {
              const active = settings.notificationMembers.includes(m.name);
              return (
                <Pressable
                  key={m.id}
                  style={[styles.chip, active && styles.chipActive]}
                  onPress={() => toggleNotifyMember(m.name)}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {m.name}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  container: { flex: 1, backgroundColor: '#f8fafc' },
  content: { padding: 14, gap: 14, paddingBottom: 100 },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    gap: 10,
  },
  sectionTitle: { fontSize: 14, fontWeight: '800', color: '#0c4a6e' },
  label: { fontSize: 12, fontWeight: '700', color: '#334155', marginTop: 4 },
  nicknameRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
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
  saveBtn: {
    backgroundColor: '#0284c7',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
  },
  saveBtnText: { color: '#ffffff', fontSize: 12, fontWeight: '800' },
  previewBox: {
    backgroundColor: '#f0f9ff',
    borderWidth: 1,
    borderColor: '#bae6fd',
    borderRadius: 10,
    padding: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  previewLabel: { fontSize: 11, color: '#0369a1', fontWeight: '700', flex: 1 },
  previewText: { fontSize: 14, color: '#0c4a6e', fontWeight: '900' },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#f1f5f9',
  },
  chipActive: { backgroundColor: '#0284c7' },
  chipText: { fontSize: 12, fontWeight: '600', color: '#334155' },
  chipTextActive: { color: '#ffffff' },
  switchRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 4,
  },
  switchLabel: { fontSize: 12, color: '#334155', fontWeight: '600' },
});
