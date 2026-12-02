import React, { useEffect, useRef } from 'react';
import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { AuthProvider, useAuth } from '../src/context/AuthContext';
import { View, ActivityIndicator, Pressable, Text, AppState, Platform, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../src/theme';
import { logEvent } from '../src/lib/events';

// Foregrounding the app again within this window counts as the same open.
const OPEN_GAP_MS = 5 * 60 * 1000;

function useAppOpenTracking(uid: string | undefined) {
  const lastOpen = useRef(0);

  useEffect(() => {
    if (!uid) return;

    const logOpen = () => {
      const now = Date.now();
      if (now - lastOpen.current < OPEN_GAP_MS) return;
      lastOpen.current = now;
      logEvent('app_opened');
    };

    logOpen();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') logOpen();
    });
    return () => sub.remove();
  }, [uid]);
}

function RootNavigation() {
  const { user, initializing } = useAuth();
  const segments = useSegments();
  const router = useRouter();
  useAppOpenTracking(user?.uid);

  useEffect(() => {
    if (initializing) return;

    const inAuthGroup = segments[0] === '(auth)';

    if (!user && !inAuthGroup) {
      router.replace('/(auth)/login');
    } else if (user && inAuthGroup) {
      router.replace('/(tabs)');
    }
  }, [user, initializing, segments]);

  if (initializing) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg }}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        headerTintColor: colors.text,
        headerTitleStyle: { fontWeight: '700', color: colors.text },
        headerShadowVisible: false,
        headerStyle: { backgroundColor: colors.surface },
        contentStyle: { backgroundColor: colors.bg },
      }}
    >
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="(auth)" />
      <Stack.Screen
        name="create"
        options={{
          headerShown: true,
          title: 'New game',
          presentation: 'modal',
          headerLeft: () => (
            <Pressable
              onPress={() => router.back()}
              hitSlop={12}
              accessibilityRole="button"
              style={{ paddingLeft: Platform.OS === 'web' ? 16 : 0, paddingRight: 12 }}
            >
              <Text style={{ color: colors.accent, fontSize: 16, fontWeight: '600' }}>Cancel</Text>
            </Pressable>
          ),
        }}
      />
      <Stack.Screen
        name="game/[id]"
        options={{
          headerShown: true,
          title: '',
          // The native back button was rendering as an empty circle with no
          // chevron, so draw our own. Swipe-back still works.
          headerBackVisible: false,
          headerLeft: () => (
            <Pressable
              onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel="Back"
            >
              <Ionicons name="chevron-back" size={26} color={colors.text} />
            </Pressable>
          ),
        }}
      />
    </Stack>
  );
}

// On a laptop browser the app sits in a phone-width column instead of
// stretching edge to edge. Phones are narrower than the column, so nothing
// changes there.
const COLUMN = 560;

export default function RootLayout() {
  const { width } = useWindowDimensions();
  const wide = Platform.OS === 'web' && width > COLUMN;
  const webColumn = wide
    ? { flex: 1, width: '100%' as const, maxWidth: COLUMN, alignSelf: 'center' as const,
        borderLeftWidth: 1, borderRightWidth: 1, borderColor: colors.border, backgroundColor: colors.bg }
    : { flex: 1 };
  return (
    <AuthProvider>
      <StatusBar style="dark" />
      <View style={{ flex: 1, backgroundColor: wide ? '#e8ecf2' : colors.bg }}>
        <View style={webColumn}>
          <RootNavigation />
        </View>
      </View>
    </AuthProvider>
  );
}
