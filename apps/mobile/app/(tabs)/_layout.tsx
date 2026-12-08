import { Tabs, useRouter } from 'expo-router';
import { Pressable, Text } from 'react-native';

function TabIcon({ emoji }: { emoji: string }) {
  return <Text style={{ fontSize: 19 }}>{emoji}</Text>;
}

export default function TabsLayout() {
  const router = useRouter();

  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: '#f0f9ff' },
        headerTintColor: '#0c4a6e',
        headerTitleStyle: { fontWeight: '800' },
        tabBarActiveTintColor: '#0284c7',
        tabBarInactiveTintColor: '#64748b',
        tabBarStyle: {
          backgroundColor: '#ffffff',
          borderTopColor: '#e0f2fe',
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: '聖地探索',
          tabBarLabel: '探索',
          tabBarIcon: () => <TabIcon emoji="🧭" />,
        }}
      />
      <Tabs.Screen
        name="map"
        options={{
          title: '聖地マップ',
          tabBarLabel: 'マップ',
          tabBarIcon: () => <TabIcon emoji="🗺️" />,
        }}
      />
      <Tabs.Screen
        name="register"
        options={{
          title: '聖地登録',
          tabBarLabel: '聖地登録',
          tabBarIcon: () => <TabIcon emoji="📍" />,
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'マイページ',
          tabBarLabel: 'マイページ',
          tabBarIcon: () => <TabIcon emoji="🏆" />,
          headerRight: () => (
            <Pressable
              onPress={() => router.push('/settings')}
              accessibilityLabel="設定を開く"
              style={{
                marginRight: 14,
                paddingHorizontal: 10,
                paddingVertical: 5,
                borderRadius: 999,
                backgroundColor: '#e0f2fe',
              }}
            >
              <Text style={{ fontSize: 13, fontWeight: '800', color: '#0369a1' }}>
                ⚙️ 設定
              </Text>
            </Pressable>
          ),
        }}
      />
    </Tabs>
  );
}
